import {
  createProjectFieldConfig,
  fieldCoordinateLengthMeters,
  fieldCoordinateWidthMeters,
} from "../field/fieldConfig";
import { roundToBLinePrecision } from "./blineJson";

declare const frameTag: unique symbol;

interface Pose {
  x_meters: number;
  y_meters: number;
  rotation_radians: number;
}

export type BlueCornerPose = Pose & { readonly [frameTag]?: "blue-corner" };
export type FieldCenterPose = Pose & { readonly [frameTag]?: "field-center" };

export interface FieldSize {
  length_meters: number;
  width_meters: number;
}

export type FieldFrameAnswer =
  | { frame: "blue-corner"; field: FieldSize }
  | { frame: "field-center" };

export interface FieldDocument {
  name: string;
  content: unknown;
}

export interface UnstatedFrameExample {
  name: string;
  pose: BlueCornerPose;
}

export interface RecordedField {
  projectId: string | null;
  fieldId: string | null;
  customFields: { id: string; name: string; size: FieldSize }[];
  gridSize: FieldSize | null;
}

export interface UnstatedFieldFrame {
  pathCount: number;
  example: UnstatedFrameExample | null;
  range: Record<"x_meters" | "y_meters", { min: number; max: number }>;
  recordedField: RecordedField;
}

export class UnstatedFieldFrameError extends Error {
  override name = "UnstatedFieldFrameError";

  constructor(readonly unstated: UnstatedFieldFrame) {
    super(
      "These paths don’t say which field coordinates they use, so BLine did not open them.",
    );
  }
}

export class UnreadablePathError extends Error {
  override name = "UnreadablePathError";
}

export const fieldCenterDocumentVersion = 2;

export function fieldCenterPose(
  pose: BlueCornerPose,
  field: FieldSize,
): FieldCenterPose {
  return {
    x_meters: roundToBLinePrecision(field.length_meters / 2 - pose.x_meters),
    y_meters: roundToBLinePrecision(field.width_meters / 2 - pose.y_meters),
    rotation_radians: oppositeHeading(pose.rotation_radians),
  };
}

export function readFieldCenterElements(
  input: unknown,
  context: string,
): unknown[] {
  const elements = isObject(input) ? input.path_elements : undefined;
  if (
    isObject(elements) &&
    Object.keys(elements).length === 1 &&
    Array.isArray(elements.field_center)
  ) {
    return elements.field_center;
  }
  if (Array.isArray(elements)) {
    throw new UnreadablePathError(
      `${context} doesn’t say which field coordinates it uses.`,
    );
  }
  if (isObject(elements)) {
    throw new UnreadablePathError(
      `${context} uses field coordinates this version of BLine doesn’t know.`,
    );
  }
  throw new UnreadablePathError(`${context} has no path_elements.`);
}

export function findUnstatedFieldFrame(
  documents: readonly FieldDocument[],
): UnstatedFieldFrame | null {
  let found = false;
  let pathCount = 0;
  let example: UnstatedFrameExample | null = null;
  const range = {
    x_meters: { min: 0, max: 0 },
    y_meters: { min: 0, max: 0 },
  };
  for (const { name, content } of documents) {
    visitUnstatedPoses(content, name, false, {
      path: () => {
        pathCount += 1;
      },
      pose: (pose, owner) => {
        found = true;
        example ??= { name: owner, pose };
        for (const axis of ["x_meters", "y_meters"] as const) {
          range[axis].min = Math.min(range[axis].min, pose[axis]);
          range[axis].max = Math.max(range[axis].max, pose[axis]);
        }
      },
    });
  }
  return found
    ? {
        pathCount,
        example,
        range,
        recordedField: findRecordedField(documents),
      }
    : null;
}

export function requireStatedFieldFrame(
  documents: readonly FieldDocument[],
): void {
  const unstated = findUnstatedFieldFrame(documents);
  if (unstated) throw new UnstatedFieldFrameError(unstated);
}

export function toFieldCenter(
  documents: readonly FieldDocument[],
  answer: FieldFrameAnswer,
): FieldDocument[] {
  return documents.map(({ name, content }) => ({
    name,
    content: convertDocument(content, answer),
  }));
}

export function convertEditorProject<T>(
  project: T,
  answer: FieldFrameAnswer,
): T {
  return convertValue(project, {
    answer,
    stated: false,
    mark: false,
    savedByEditor: true,
  }) as T;
}

function convertDocument(content: unknown, answer: FieldFrameAnswer): unknown {
  const visit = { answer, stated: false, mark: true, savedByEditor: false };
  return Array.isArray(content)
    ? { path_elements: convertElements(content, visit) }
    : convertValue(content, visit);
}

interface Conversion {
  answer: FieldFrameAnswer;
  stated: boolean;
  mark: boolean;
  savedByEditor: boolean;
}

function convertValue(value: unknown, conversion: Conversion): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => convertValue(entry, conversion));
  }
  if (!isObject(value)) return value;
  const stated = containerStatesFrame(value);
  const inner = {
    ...conversion,
    stated: stated ?? conversion.stated,
    savedByEditor: conversion.savedByEditor || stated !== undefined,
  };
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      convertEntry(value, key, entry, inner),
    ]),
  );
}

function convertEntry(
  owner: Record<string, unknown>,
  key: string,
  entry: unknown,
  conversion: Conversion,
): unknown {
  if (Array.isArray(entry)) {
    if (key === "path_elements") return convertElements(entry, conversion);
    if (key === "path") {
      return { path_elements: convertElements(entry, conversion) };
    }
    if (key === "linked_targets" && !conversion.stated) {
      return entry.map((target) =>
        isPositioned(target)
          ? movePose(
              target.kind === "waypoint"
                ? { ...target, rotation_radians: target.rotation_radians ?? 0 }
                : target,
              conversion,
            )
          : target,
      );
    }
    if (key === "paths" && owner[archiveVersionKey] === 1 && conversion.mark) {
      return { field_center: convertValue(entry, conversion) };
    }
  }
  if (key === "start_pose" && !conversion.stated && isPositioned(entry)) {
    return movePose(entry, conversion);
  }
  if (entry === 1 && isFrameVersion(owner, key)) {
    return fieldCenterDocumentVersion;
  }
  return convertValue(entry, conversion);
}

function convertElements(
  elements: readonly unknown[],
  conversion: Conversion,
): unknown {
  const converted = elements.map((element) => {
    if (!isObject(element)) return element;
    if (element.type === "waypoint") {
      return {
        ...element,
        translation_target: movePose(
          withDefaults(element.translation_target, positionDefaults),
          conversion,
        ),
        rotation_target: movePose(
          withDefaults(element.rotation_target, headingDefaults),
          conversion,
        ),
      };
    }
    if (element.type === "translation") {
      return movePose(withDefaults(element, positionDefaults), conversion);
    }
    if (element.type === "rotation") {
      return movePose(withDefaults(element, headingDefaults), conversion);
    }
    return element;
  });
  return conversion.mark ? { field_center: converted } : converted;
}

function movePose(
  original: Record<string, unknown>,
  { answer, savedByEditor }: Conversion,
): Record<string, unknown> {
  const source = savedByEditor ? withRobotFileHeading(original) : original;
  if (answer.frame === "field-center") return source;
  const moved = fieldCenterPose(poseFrom(source), answer.field);
  const next = { ...source };
  for (const key of poseKeys) {
    if (coordinate(source[key]) !== null) next[key] = moved[key];
  }
  return next;
}

function withRobotFileHeading(
  source: Record<string, unknown>,
): Record<string, unknown> {
  const heading = coordinate(source.rotation_radians);
  return heading === null
    ? source
    : { ...source, rotation_radians: roundToBLinePrecision(heading) };
}

function visitUnstatedPoses(
  value: unknown,
  name: string,
  inheritedStated: boolean,
  found: {
    path(): void;
    pose(pose: BlueCornerPose, name: string): void;
  },
): void {
  const visitElements = (elements: readonly unknown[], owner: string) => {
    const poses = elements.flatMap((element) => {
      if (!isObject(element)) return [];
      if (element.type === "waypoint") {
        return [
          poseFrom({
            ...objectOrEmpty(element.rotation_target),
            ...objectOrEmpty(element.translation_target),
          }),
        ];
      }
      return element.type === "translation" || element.type === "rotation"
        ? [poseFrom(element)]
        : [];
    });
    if (poses.length === 0) return;
    found.path();
    for (const pose of poses) found.pose(pose, owner);
  };

  if (Array.isArray(value)) {
    if (value.some(isPathElement)) visitElements(value, name);
    else {
      for (const entry of value) {
        visitUnstatedPoses(entry, name, inheritedStated, found);
      }
    }
    return;
  }
  if (!isObject(value)) return;

  const stated = containerStatesFrame(value) ?? inheritedStated;
  const owner =
    typeof value.display_name === "string" && value.display_name.trim()
      ? value.display_name
      : typeof value.file_name === "string"
        ? value.file_name
        : name;
  for (const [key, entry] of Object.entries(value)) {
    if ((key === "path_elements" || key === "path") && Array.isArray(entry)) {
      visitElements(entry, owner);
    } else if (key === "path_elements") {
      continue;
    } else if (key === "linked_targets" && Array.isArray(entry)) {
      if (stated) continue;
      for (const target of entry) {
        if (isPositioned(target)) found.pose(poseFrom(target), owner);
      }
    } else if (key === "start_pose") {
      if (!stated && isPositioned(entry)) found.pose(poseFrom(entry), owner);
    } else {
      visitUnstatedPoses(entry, owner, stated, found);
    }
  }
}

function findRecordedField(documents: readonly FieldDocument[]): RecordedField {
  const recorded: RecordedField = {
    projectId: null,
    fieldId: null,
    customFields: [],
    gridSize: null,
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObject(value)) return;
    recorded.projectId ??= textOrNull(value.project_id);
    if (isObject(value.field)) {
      const { field } = value;
      const { custom_fields, grid_size_meters } =
        createProjectFieldConfig(field);
      recorded.fieldId ??= textOrNull(
        field.selected_field_id ?? field.selectedFieldId,
      );
      recorded.gridSize ??= grid_size_meters ?? null;
      recorded.customFields.push(
        ...custom_fields.map(({ id, name, geometry }) => ({
          id,
          name,
          size: {
            length_meters: fieldCoordinateLengthMeters(geometry),
            width_meters: fieldCoordinateWidthMeters(geometry),
          },
        })),
      );
    }
    Object.values(value).forEach(visit);
  };
  documents.forEach(({ content }) => visit(content));
  return recorded;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function containerStatesFrame(
  value: Record<string, unknown>,
): boolean | undefined {
  const version = [archiveVersionKey, "schema_version"].find((key) =>
    isFrameVersion(value, key),
  );
  return version === undefined ? undefined : value[version] !== 1;
}

function isFrameVersion(owner: Record<string, unknown>, key: string): boolean {
  return (
    key in owner &&
    (key === archiveVersionKey ||
      (key === "schema_version" && ("paths" in owner || "path" in owner)))
  );
}

function isPathElement(value: unknown): boolean {
  return (
    isObject(value) &&
    ["waypoint", "translation", "rotation", "event_trigger"].includes(
      String(value.type),
    )
  );
}

function isPositioned(value: unknown): value is Record<string, unknown> {
  return isObject(value) && "x_meters" in value && "y_meters" in value;
}

function poseFrom(source: Record<string, unknown>): BlueCornerPose {
  return {
    x_meters: coordinate(source.x_meters) ?? 0,
    y_meters: coordinate(source.y_meters) ?? 0,
    rotation_radians: coordinate(source.rotation_radians) ?? 0,
  };
}

function coordinate(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function withDefaults(
  value: unknown,
  defaults: Record<string, number>,
): Record<string, unknown> {
  const source = objectOrEmpty(value);
  const next = { ...source };
  for (const [key, fallback] of Object.entries(defaults)) {
    if (source[key] === undefined) next[key] = fallback;
  }
  return next;
}

function oppositeHeading(radians: number): number {
  let heading = roundToBLinePrecision(radians) + savedHalfTurn;
  while (heading > Math.PI) heading -= 2 * Math.PI;
  while (heading <= -Math.PI) heading += 2 * Math.PI;
  return heading;
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {};
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const savedHalfTurn = roundToBLinePrecision(Math.PI);
const archiveVersionKey = "bline_project_schema_version";
const poseKeys = ["x_meters", "y_meters", "rotation_radians"] as const;
const positionDefaults = { x_meters: 0, y_meters: 0 };
const headingDefaults = { rotation_radians: 0 };
