import { headingFromDegrees } from "../../core/model/heading";
import { createProjectConfig } from "../../core/config/projectConfig";
import {
  createPathModel,
  createWaypoint,
  createTranslationTarget,
  createRotationTarget,
  createEventTrigger,
  isAnchorElement,
  type PathModel,
  type PathElement,
} from "../../core/model/path";
import type { ProjectConfig } from "../../core/model/project";
import {
  simulatePathWithTrace,
  type SimulationTraceSample,
} from "../../core/sim";
import { blankGridFieldGeometry } from "../../core/field/fieldConfig";
import { getElementPosition, modelToFieldScene } from "../../canvas/geometry";
import { refreshAutoVelocityConstraints } from "../../core/constraints/autoVelocityApply";
import type { TourMarker, TourExperiment } from "./tourStore";
import { traceClearsObstacle, type BumperObstacle } from "./bumperClearance";

export const practiceField = { width: 18, height: 9 };
export function practicePoint(x_meters: number, y_meters: number) {
  const scene = modelToFieldScene(
    { x_meters, y_meters },
    blankGridFieldGeometry,
  );
  return { x: scene.x_meters, y: scene.y_meters };
}

export const mission = {
  start: { x_meters: 4, y_meters: 2.5 },
  pickup: { x_meters: 1, y_meters: -1.5 },
  turn: { x_meters: -3.8, y_meters: -1.8 },
  delivery: { x_meters: -6, y_meters: 2 },
  structure: { minX: -2.9, maxX: -0.7, minY: 0.3, maxY: 2.7 },
};

export const missionMarkers: readonly TourMarker[] = [
  {
    id: "lesson-start-zone",
    label: "Start",
    kind: "zone",
    xMeters: 4,
    yMeters: 2.5,
    widthMeters: 1.4,
    heightMeters: 1.4,
  },
  {
    id: "lesson-game-piece",
    label: "Pickup",
    kind: "game-piece",
    xMeters: 1,
    yMeters: -1.9,
    widthMeters: 0.45,
    heightMeters: 0.45,
  },
  {
    id: "lesson-pickup-pose",
    label: "Face the pickup",
    kind: "pose",
    xMeters: 1,
    yMeters: -1.5,
    rotationDegrees: -90,
    widthMeters: 0.85,
    heightMeters: 0.85,
  },
  {
    id: "lesson-structure",
    label: "Structure",
    kind: "structure",
    xMeters: -1.8,
    yMeters: 1.5,
    widthMeters: 2.2,
    heightMeters: 2.4,
  },
  {
    id: "lesson-goal-zone",
    label: "Delivery",
    kind: "zone",
    xMeters: -6,
    yMeters: 2,
    widthMeters: 1.4,
    heightMeters: 1.4,
  },
  {
    id: "lesson-delivery-pose",
    label: "Delivery heading",
    kind: "pose",
    xMeters: -6,
    yMeters: 2,
    rotationDegrees: 90,
    widthMeters: 0.85,
    heightMeters: 0.85,
  },
];
export const buildMarkers = missionMarkers
  .filter((marker) => marker.kind === "zone")
  .map((marker) => ({
    ...marker,
    label: marker.id === "lesson-goal-zone" ? "End" : marker.label,
  }));

export function practiceConfig(): ProjectConfig {
  const config = createProjectConfig();
  config.gui.field.selected_field_id = "blank-grid";
  config.gui.robot = { length_meters: 0.8, width_meters: 0.8 };
  config.kinematic_constraints.default_max_velocity_meters_per_sec = 3;
  config.kinematic_constraints.default_max_acceleration_meters_per_sec2 = 3;
  return config;
}

export function waypoint(x: number, y: number, heading = 180) {
  return createWaypoint({
    translation_target: createTranslationTarget({ x_meters: x, y_meters: y }),
    rotation_target: createRotationTarget({
      rotation_radians: headingFromDegrees(heading),
      t_ratio: 0,
    }),
  });
}
export function translation(x: number, y: number, radius = 0.25) {
  return createTranslationTarget({
    x_meters: x,
    y_meters: y,
    intermediate_handoff_radius_meters: radius,
    handoff_radius_source: "manual",
  });
}
export function createBuildPath() {
  return createPathModel();
}
export function createShapePath() {
  return createPathModel({
    path_elements: [waypoint(4, 2.5), waypoint(-6, 2, 90)],
  });
}
export function createSpeedPath() {
  return createPathModel({
    path_elements: [
      waypoint(4, 2.5, -90),
      translation(1, -1.5),
      translation(-3.8, -1.8, 0.7),
      waypoint(-6, 2, 90),
    ],
  });
}
/** The first local-speed exercise begins with a real proposal and a separate turn cell. */
export function createSpeedLessonPath() {
  return refreshAutoVelocityConstraints(createSpeedPath(), practiceConfig(), {
    whenPresentOnly: false,
  });
}
export function createHandoffPath() {
  return createPathModel({
    path_elements: [
      waypoint(4, 2.5),
      translation(-1.8, -2.3, 0.7),
      waypoint(-6, 2, 90),
    ],
    constraints: {
      ...createPathModel().constraints,
      max_velocity_meters_per_sec: 1,
    },
    ranged_constraints: [
      {
        key: "max_velocity_meters_per_sec",
        value: 1,
        source: "manual",
        start_ordinal: 1,
        end_ordinal: 3,
      },
    ],
  });
}
export function createHeadingPath() {
  return createPathModel({
    path_elements: [waypoint(4, 2.5), translation(1, -1.5)],
  });
}
export function createEventsPath() {
  const path = createHeadingPath();
  path.path_elements.splice(
    1,
    0,
    createRotationTarget({
      rotation_radians: headingFromDegrees(-90),
      t_ratio: 0.5,
      profiled_rotation: true,
    }),
  );
  path.ranged_constraints = [
    {
      key: "max_velocity_meters_per_sec",
      value: 2,
      source: "manual",
      start_ordinal: 1,
      end_ordinal: 2,
    },
  ];
  return path;
}
export function createMissionPath(broken = false): PathModel {
  const pickup = waypoint(1, -1.5, -90);
  pickup.translation_target.intermediate_handoff_radius_meters = 0.15;
  pickup.translation_target.handoff_radius_source = "manual";
  return createPathModel({
    path_elements: [
      waypoint(4, 2.5),
      createRotationTarget({
        rotation_radians: headingFromDegrees(-90),
        t_ratio: 0.65,
        profiled_rotation: true,
      }),
      createEventTrigger({
        t_ratio: 0.8,
        lib_key: broken ? "" : "startIntake",
      }),
      pickup,
      translation(-3.8, -1.8, 0.25),
      createEventTrigger({ t_ratio: 0.85, lib_key: "prepareDelivery" }),
      waypoint(-6, broken ? 4.75 : 2, 90),
    ],
  });
}

export function anchorPositions(path: PathModel) {
  return path.path_elements.flatMap((element, index) => {
    const point = isAnchorElement(element)
      ? getElementPosition(path.path_elements, index)
      : null;
    return point ? [{ ...point, index }] : [];
  });
}

export function geometrySignature(path: PathModel | null): string {
  return JSON.stringify(
    path?.path_elements.map((element, index) => ({
      type: element.type,
      point: getElementPosition(path.path_elements, index),
    })) ?? [],
  );
}

export function near(
  point: { x_meters: number; y_meters: number } | null | undefined,
  target: { x_meters: number; y_meters: number },
  tolerance = 0.6,
) {
  return (
    !!point &&
    Math.hypot(
      point.x_meters - target.x_meters,
      point.y_meters - target.y_meters,
    ) <= tolerance
  );
}

/** A conservative bumper envelope, including the space between samples. */
export function segmentClearsStructure(
  a: { x_meters: number; y_meters: number },
  b: { x_meters: number; y_meters: number },
  margin: number,
): boolean {
  const box = mission.structure;
  let enter = 0;
  let leave = 1;
  for (const [start, delta, low, high] of [
    [a.x_meters, b.x_meters - a.x_meters, box.minX - margin, box.maxX + margin],
    [a.y_meters, b.y_meters - a.y_meters, box.minY - margin, box.maxY + margin],
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (start < low || start > high) return true;
    } else {
      const t1 = (low - start) / delta;
      const t2 = (high - start) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));
      if (enter > leave) return true;
    }
  }
  return false;
}

let cached: {
  path: PathModel;
  config: ProjectConfig;
  result: ReturnType<typeof simulatePathWithTrace>;
} | null = null;
export function practiceSimulation(path: PathModel, config: ProjectConfig) {
  if (cached?.path === path && cached.config === config) return cached.result;
  const result = simulatePathWithTrace(path, config, { dt_s: 0.02 });
  cached = { path, config, result };
  return result;
}
export function clearance(
  path: PathModel,
  config: ProjectConfig,
  obstacleOrLegacyPreview: BumperObstacle | boolean = mission.structure,
): boolean {
  const obstacle =
    typeof obstacleOrLegacyPreview === "boolean"
      ? mission.structure
      : obstacleOrLegacyPreview;
  return traceClearsObstacle(
    practiceSimulation(path, config).trace,
    config.gui.robot,
    obstacle,
  );
}
export function withinField(
  path: PathModel,
  config: ProjectConfig,
  preview = false,
) {
  const margin =
    Math.hypot(config.gui.robot.length_meters, config.gui.robot.width_meters) /
    2;
  const points = preview
    ? practiceSimulation(path, config).trace.map((point) => ({
        x_meters: point.x_m,
        y_meters: point.y_m,
      }))
    : anchorPositions(path);
  return (
    points.length > 0 &&
    points.every(
      (point) =>
        Math.abs(point.x_meters) <= practiceField.width / 2 - margin &&
        Math.abs(point.y_meters) <= practiceField.height / 2 - margin,
    )
  );
}

export function sampleAtTime(
  trace: readonly SimulationTraceSample[],
  time: number,
) {
  if (trace.length === 0) return null;
  let low = 0;
  let high = trace.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (trace[middle].time_s < time) low = middle + 1;
    else high = middle;
  }
  return trace[low];
}

export function cornerReplayWindow(
  trace: readonly SimulationTraceSample[],
  kind: TourExperiment,
  path: PathModel,
): { start: number; end: number } {
  const lastTime = trace.at(-1)?.time_s ?? 0;
  const anchors = anchorPositions(path);
  const target =
    kind === "handoff" ? anchors[1] : kind === "speed" ? anchors[2] : null;
  if (!target) return { start: 0, end: lastTime };
  let closest = 0;
  let distance = Infinity;
  trace.forEach((point, i) => {
    const next = Math.hypot(
      point.x_m - target.x_meters,
      point.y_m - target.y_meters,
    );
    if (next < distance) {
      closest = i;
      distance = next;
    }
  });
  return {
    start: Math.max(0, (trace[closest]?.time_s ?? 0) - 1.3),
    end: Math.min(lastTime, (trace[closest]?.time_s ?? 0) + 1.6),
  };
}

export function demonstrationPaths(kind: TourExperiment): {
  before: PathModel;
  after: PathModel;
  labels: [string, string];
} {
  if (kind === "handoff") {
    const before = createHandoffPath();
    (
      before.path_elements[1] as ReturnType<typeof translation>
    ).intermediate_handoff_radius_meters = 0.25;
    const after = structuredClone(before);
    (
      after.path_elements[1] as ReturnType<typeof translation>
    ).intermediate_handoff_radius_meters = 1.5;
    return { before, after, labels: ["0.25 m radius", "1.5 m radius"] };
  }
  if (kind === "events") {
    const before = createEventsPath();
    before.path_elements.splice(
      2,
      0,
      createEventTrigger({ lib_key: "startIntake", t_ratio: 0.7 }),
    );
    const after = structuredClone(before);
    after.ranged_constraints[0].value = 1;
    return {
      before,
      after,
      labels: ["2 m/s limit, event at 0.7", "1 m/s limit, event at 0.7"],
    };
  }
  if (kind === "speed") {
    const before = createSpeedPath();
    const after = structuredClone(before);
    after.ranged_constraints = [
      {
        key: "max_velocity_meters_per_sec",
        value: 1.2,
        start_ordinal: 3,
        end_ordinal: 3,
        source: "manual",
      },
    ];
    return { before, after, labels: ["Global speed", "Slower approach"] };
  }
  const before = createHeadingPath();
  before.path_elements.splice(
    1,
    0,
    createRotationTarget({
      rotation_radians: headingFromDegrees(-90),
      t_ratio: 0.6,
      profiled_rotation: false,
    }),
  );
  const after = structuredClone(before);
  (
    after.path_elements[1] as ReturnType<typeof createRotationTarget>
  ).profiled_rotation = true;
  return { before, after, labels: ["Non-profiled", "Profiled"] };
}

export function elementPositionSignature(element: PathElement): string {
  if (element.type === "waypoint")
    return JSON.stringify([
      element.translation_target.x_meters,
      element.translation_target.y_meters,
    ]);
  if (element.type === "translation")
    return JSON.stringify([element.x_meters, element.y_meters]);
  return JSON.stringify(element);
}
