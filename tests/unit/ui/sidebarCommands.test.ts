import { createSetHandoffModeCommand } from "../../../src/canvas/modelSync";
import { createHistoryStore } from "../../../src/state/historyStore";
import { createProjectStore } from "../../../src/state/projectStore";
import {
  deserializePath,
  serializePath,
} from "../../../src/core/io/projectSerde";
import type { PathModel } from "../../../src/core/model/path";
import { describe, expect, it } from "vitest";
import { seedHandoffRadii } from "../../../src/core/bend/autoSeedHandoffRadii";
import { clearGeneratedAutoConstraints } from "../../../src/core/constraints/autoConstraintGeneration";
import {
  canClearAutomaticConstraints,
  canGenerateAutomaticConstraints,
} from "../../../src/state/automaticConstraints";
import { defaultFieldGeometry } from "../../../src/core/field/fieldConfig";
import {
  createProjectDocument,
  type ProjectDocument,
} from "../../../src/core/io/projectSchema";
import {
  createEventTrigger,
  createRotationTarget,
  createPathModel,
  createTranslationTarget,
  createWaypoint,
  getHandoffRadiusSource,
  isEventTrigger,
  isTranslationTarget,
  isWaypoint,
  setHandoffRadiusSource,
} from "../../../src/core/model/path";
import {
  getPathElementLinkedTargetId,
  setPathElementLinkedTargetId,
} from "../../../src/core/linkedTargets";
import { createProject } from "../../../src/core/model/project";
import {
  applyPathStructureEdit,
  canMovePathElement,
  type PathStructureEdit,
} from "../../../src/core/model/projectPathEdits";
import {
  createConvertedElement,
  createDefaultElement,
  createAddRangedConstraintCommand,
  createRemoveRangedConstraintCommand,
  createSetScalarConstraintCommand,
  createSplitRangedConstraintCommand,
  createUpdateRangedConstraintCommand,
  getAddableElementTypes,
  getInsertionIndex,
  getSwitchableElementTypes,
  handoffRadiusChipsForPath,
} from "../../../src/ui/sidebar/sidebarCommands";

function applyStructureToDocument(
  document: ProjectDocument,
  edit: PathStructureEdit,
): ProjectDocument["path"] {
  const project = createProject({
    project_id: document.project_id,
    display_name: document.display_name,
    config: document.config,
    paths: [
      {
        path_id: "test-path",
        display_name: "Test Path",
        file_name: "test-path.json",
        path: document.path,
      },
    ],
  });
  return applyPathStructureEdit(project, "test-path", edit).project.paths[0]
    .path;
}

describe("sidebar commands", () => {
  it("rounds the heading it works out when an event becomes a rotation", () => {
    const path = createPathModel({
      path_elements: [
        createWaypoint(),
        createEventTrigger({ t_ratio: 0.5, lib_key: "shoot" }),
        createTranslationTarget({ y_meters: 4 }),
      ],
    });
    const { config } = exampleProject();

    expect(createConvertedElement(path, 1, "rotation")).toMatchObject({
      rotation_radians: 3.14159,
    });
    expect(createDefaultElement(path, config, "rotation", 1)).toMatchObject({
      rotation_radians: 3.14159,
    });
  });

  it("copies a stored heading exactly when a waypoint becomes a rotation", () => {
    const heading = 0.7854 + 3.14159 - 2 * Math.PI;
    const path = createPathModel({
      path_elements: [
        createWaypoint(),
        createWaypoint({
          rotation_target: createRotationTarget({ rotation_radians: heading }),
        }),
        createTranslationTarget({ x_meters: -4 }),
      ],
    });

    expect(createConvertedElement(path, 1, "rotation")).toMatchObject({
      rotation_radians: heading,
    });
  });

  it.each(["progress", "radius", undefined] as const)(
    "preserves handoff mode %s through anchor conversion, history and export",
    (mode) => {
      const path = createPathModel({
        path_elements: [
          createTranslationTarget(),
          createTranslationTarget({
            x_meters: 2,
            handoff_mode: mode,
            intermediate_handoff_radius_meters: 0.4,
            handoff_radius_source: "manual",
          }),
          createTranslationTarget({ x_meters: 4 }),
        ],
      });
      const project = createProject({
        project_id: "conversion",
        display_name: "Conversion",
        paths: [
          {
            path_id: "test",
            display_name: "Test",
            file_name: "test.json",
            path,
          },
        ],
      });
      const store = createProjectStore();
      store.setState({ project, activePathId: "test" });
      const current = () => store.getState().project!.paths[0].path;
      for (const type of ["waypoint", "translation"] as const) {
        const before = structuredClone(current());
        const converted = createConvertedElement(before, 1, type)!;
        expect(
          store.getState().applyPathStructureEdit({
            kind: "convert",
            index: 1,
            element: converted,
          }).status,
        ).toBe("applied");
        const after = structuredClone(current());
        const loaded = deserializePath(serializePath(after));
        const element = loaded.path_elements[1];
        const translation = isWaypoint(element)
          ? element.translation_target
          : element;
        expect(translation).toMatchObject({
          type: "translation",
          x_meters: 2,
          intermediate_handoff_radius_meters: 0.4,
        });
        expect(
          isTranslationTarget(translation) && translation.handoff_mode,
        ).toBe(mode);
        store.getState().undo();
        expect(current()).toEqual(before);
        store.getState().redo();
        expect(current()).toEqual(after);
      }
    },
  );
  it("undoes and redoes handoff inheritance without replacing geometry or constraints", () => {
    const path = createPathModel({
      path_elements: [
        createWaypoint(),
        createTranslationTarget({ x_meters: 3 }),
      ],
    });
    const history = createHistoryStore<PathModel>();
    let edited = history
      .getState()
      .execute(path, createSetHandoffModeCommand(path, null, "progress"));
    edited = history
      .getState()
      .execute(edited, createSetHandoffModeCommand(edited, 0, "radius"));
    expect(edited.path_elements[0]).toMatchObject({
      translation_target: { handoff_mode: "radius" },
    });
    edited = history.getState().undo(edited).value;
    expect(edited.path_elements).toEqual(path.path_elements);
    expect(edited.handoff_mode).toBe("progress");
    edited = history.getState().undo(edited).value;
    expect(edited).toEqual(path);
    edited = history.getState().redo(edited).value;
    edited = history.getState().redo(edited).value;
    expect(edited.handoff_mode).toBe("progress");
    expect(edited.path_elements[0]).toMatchObject({
      translation_target: { handoff_mode: "radius" },
    });
    expect(edited.constraints).toEqual(path.constraints);
  });

  it("changes selected handoff modes together and restores each override on undo", () => {
    const path = createPathModel({
      handoff_mode: "progress",
      path_elements: [
        createWaypoint({
          translation_target: createTranslationTarget({
            handoff_mode: "radius",
            intermediate_handoff_radius_meters: 0.25,
            handoff_radius_source: "manual",
          }),
        }),
        createRotationTarget(),
        createTranslationTarget({
          x_meters: 3,
          intermediate_handoff_radius_meters: 0.7,
          handoff_radius_source: "auto",
        }),
        createTranslationTarget({ x_meters: 5, handoff_mode: "radius" }),
      ],
    });
    const before = structuredClone(path);
    const history = createHistoryStore<PathModel>();
    const edited = history
      .getState()
      .execute(path, createSetHandoffModeCommand(path, [0, 2], "progress"));
    const expected = structuredClone(path);
    const waypoint = expected.path_elements[0];
    const translation = expected.path_elements[2];
    if (!isWaypoint(waypoint) || !isTranslationTarget(translation))
      throw new Error("Expected waypoint and translation test targets");
    waypoint.translation_target.handoff_mode = "progress";
    translation.handoff_mode = "progress";
    expect(edited).toEqual(expected);
    expect(path).toEqual(before);
    const restored = history.getState().undo(edited).value;
    expect(restored).toEqual(before);
    expect(history.getState().redo(restored).value).toEqual(expected);
    const roundTrip = deserializePath(serializePath(edited));
    expect(roundTrip.path_elements).toMatchObject([
      { translation_target: { handoff_mode: "progress" } },
      { type: "rotation" },
      { handoff_mode: "progress" },
      { handoff_mode: "radius" },
    ]);
  });

  it("inserts and removes elements through Project structural edits", () => {
    const project = exampleProject();
    const element = createDefaultElement(
      project.path,
      project.config,
      "event_trigger",
      0,
    );
    const inserted = applyStructureToDocument(project, {
      kind: "insert",
      index: 1,
      element,
    });

    expect(inserted.path_elements).toHaveLength(3);
    expect(isEventTrigger(inserted.path_elements[1])).toBe(true);
    expect(inserted.path_elements[1]).toMatchObject({ lib_key: "" });
    expect(project.path.path_elements).toHaveLength(2);

    const insertedDocument = { ...project, path: inserted };
    const removed = applyStructureToDocument(insertedDocument, {
      kind: "remove",
      index: 1,
    });
    expect(removed.path_elements).toEqual(project.path.path_elements);
  });

  it("duplicates an element as an independent, unlinked copy", () => {
    const project = exampleProject();
    const linked = setPathElementLinkedTargetId(
      project.path.path_elements[0],
      "target-1",
    );
    project.path.path_elements[0] = linked;

    const applied = applyStructureToDocument(project, {
      kind: "duplicate",
      index: 0,
    });

    expect(applied.path_elements).toHaveLength(3);
    const original = applied.path_elements[0];
    const copy = applied.path_elements[1];
    expect(isTranslationTarget(original)).toBe(true);
    expect(isTranslationTarget(copy)).toBe(true);
    if (isTranslationTarget(original) && isTranslationTarget(copy)) {
      expect([copy.x_meters, copy.y_meters]).toEqual([
        original.x_meters,
        original.y_meters,
      ]);
    }
    // The dangling original link is cleaned up and the copy is independent.
    expect(getPathElementLinkedTargetId(original)).toBeNull();
    expect(getPathElementLinkedTargetId(copy)).toBeNull();
  });

  it("inserts generated curve elements as one structural edit", () => {
    const project = exampleProject();
    const inserted = applyStructureToDocument(project, {
      kind: "insert-many",
      index: 1,
      elements: [
        createTranslationTarget({ x_meters: 2, y_meters: 1 }),
        createTranslationTarget({ x_meters: 3, y_meters: 2 }),
      ],
    });

    expect(inserted.path_elements).toHaveLength(4);
    expect(
      inserted.path_elements
        .filter(isTranslationTarget)
        .map((element) => [element.x_meters, element.y_meters]),
    ).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 4],
    ]);
  });

  it("keeps rotation-domain insertions between translation anchors", () => {
    const project = exampleProject();

    expect(getAddableElementTypes(project.path)).toEqual([
      "waypoint",
      "translation",
      "rotation",
      "event_trigger",
    ]);
    expect(getInsertionIndex(project.path, "rotation", null)).toBe(1);
    expect(getInsertionIndex(project.path, "event_trigger", 1)).toBe(1);
    expect(getInsertionIndex(project.path, "waypoint", 1)).toBe(2);
  });

  it("allows leading rotation-domain elements once a destination exists", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [createTranslationTarget({ x_meters: 1, y_meters: 1 })],
      }),
    });

    expect(getAddableElementTypes(project.path)).toEqual([
      "waypoint",
      "translation",
      "rotation",
      "event_trigger",
    ]);
    expect(
      createDefaultElement(project.path, project.config, "event_trigger", 0)
        .type,
    ).toBe("event_trigger");
    expect(getInsertionIndex(project.path, "event_trigger", 0)).toBe(0);
  });

  it("uses the project handoff default for new anchor elements", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      config: {
        kinematic_constraints: {
          default_intermediate_handoff_radius_meters: 0.45,
        },
      },
      path: createPathModel({
        path_elements: [createTranslationTarget({ x_meters: 1, y_meters: 1 })],
      }),
    });

    const translation = createDefaultElement(
      project.path,
      project.config,
      "translation",
      0,
    );
    const waypoint = createDefaultElement(
      project.path,
      project.config,
      "waypoint",
      0,
    );

    expect(isTranslationTarget(translation)).toBe(true);
    if (isTranslationTarget(translation)) {
      expect(translation.intermediate_handoff_radius_meters).toBe(0.45);
      expect(translation.handoff_radius_source).toBe("auto");
    }
    expect(isWaypoint(waypoint)).toBe(true);
    if (isWaypoint(waypoint)) {
      expect(
        waypoint.translation_target.intermediate_handoff_radius_meters,
      ).toBe(0.45);
      expect(waypoint.translation_target.handoff_radius_source).toBe("auto");
    }
  });

  it("seeds only the second anchor from the ghost pose without mutating it", () => {
    const project = exampleProject();
    const ghost = { x_meters: 2.3, y_meters: 1.1, rotation_radians: 0.73 };
    const path = createPathModel({
      path_elements: [createWaypoint()],
      preview: { start_pose: ghost },
    });
    for (const type of ["translation", "waypoint"] as const) {
      for (const selected of [null, 0]) {
        const element = createDefaultElement(
          path,
          project.config,
          type,
          selected,
        );
        const translation = isWaypoint(element)
          ? element.translation_target
          : element;
        expect(translation).toMatchObject({
          x_meters: ghost.x_meters,
          y_meters: ghost.y_meters,
        });
        if (isWaypoint(element))
          expect(element.rotation_target.rotation_radians).toBe(
            ghost.rotation_radians,
          );
        const extended = {
          ...path,
          path_elements: [...path.path_elements, element],
        };
        const third = createDefaultElement(
          extended,
          project.config,
          "translation",
          1,
        );
        expect(third).toMatchObject({
          x_meters: ghost.x_meters - 0.75,
          y_meters: ghost.y_meters - 0.35,
        });
      }
    }
    expect(path.path_elements).toHaveLength(1);
    expect(path.preview?.start_pose).toEqual(ghost);
  });

  it("bounds new translation elements by the field, not robot size", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      config: {
        gui: {
          robot: {
            length_meters: 4,
            width_meters: 4,
          },
        },
      },
      path: createPathModel({
        path_elements: [
          createTranslationTarget({
            x_meters: -defaultFieldGeometry.length_meters,
            y_meters: -defaultFieldGeometry.width_meters,
          }),
        ],
      }),
    });

    const translation = createDefaultElement(
      project.path,
      project.config,
      "translation",
      0,
    );

    expect(isTranslationTarget(translation)).toBe(true);
    if (isTranslationTarget(translation)) {
      expect(translation.x_meters).toBeCloseTo(-8.27, 9);
      expect(translation.y_meters).toBeCloseTo(-4.035, 9);
    }
  });

  it("limits only the final element type to anchors", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createWaypoint({
            translation_target: createTranslationTarget({
              x_meters: 2,
              y_meters: 2,
            }),
          }),
          createTranslationTarget({ x_meters: 4, y_meters: 4 }),
        ],
      }),
    });

    expect(getSwitchableElementTypes(project.path, 2)).toEqual([
      "translation",
      "waypoint",
    ]);
    expect(getSwitchableElementTypes(project.path, 1)).toEqual([
      "translation",
      "waypoint",
      "rotation",
      "event_trigger",
    ]);
    expect(createConvertedElement(project.path, 2, "rotation")).toBeNull();
  });

  it("remaps ranged constraints when path structure changes", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createTranslationTarget({ x_meters: 4, y_meters: 4 }),
        ],
        ranged_constraints: [
          {
            key: "max_velocity_meters_per_sec",
            value: 2,
            start_ordinal: 1,
            end_ordinal: 2,
          },
        ],
      }),
    });
    const insertedElement = createTranslationTarget({
      x_meters: 0,
      y_meters: 0,
    });

    const inserted = applyStructureToDocument(project, {
      kind: "insert",
      index: 0,
      element: insertedElement,
    });

    expect(inserted.ranged_constraints).toEqual([
      {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 2,
        end_ordinal: 3,
      },
    ]);

    const removed = applyStructureToDocument(
      { ...project, path: inserted },
      { kind: "remove", index: 0 },
    );

    expect(removed.ranged_constraints).toEqual([
      {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 1,
        end_ordinal: 2,
      },
    ]);
  });

  it("reorders path elements while preserving ranged constraint identity", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createTranslationTarget({ x_meters: 2, y_meters: 2 }),
          createTranslationTarget({ x_meters: 3, y_meters: 3 }),
        ],
        ranged_constraints: [
          {
            key: "max_velocity_meters_per_sec",
            value: 2,
            start_ordinal: 1,
            end_ordinal: 2,
          },
        ],
      }),
    });

    expect(canMovePathElement(project.path, 2, 1)).toBe(true);
    const moved = applyStructureToDocument(project, {
      kind: "reorder",
      fromIndex: 2,
      toIndex: 1,
    });

    expect(moved.path_elements.map((element) => element.type)).toEqual([
      "translation",
      "translation",
      "translation",
    ]);
    expect(moved.ranged_constraints).toEqual([
      {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 1,
        end_ordinal: 3,
      },
    ]);
  });

  it("converts element types with explicit ordinal remapping", () => {
    const project = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createRotationTarget({ rotation_radians: Math.PI / 4, t_ratio: 0.5 }),
          createTranslationTarget({ x_meters: 4, y_meters: 4 }),
        ],
        ranged_constraints: [
          {
            key: "max_velocity_deg_per_sec",
            value: 600,
            start_ordinal: 1,
            end_ordinal: 1,
          },
        ],
      }),
    });
    const converted = createConvertedElement(project.path, 1, "event_trigger");

    expect(converted).not.toBeNull();
    if (!converted) {
      return;
    }
    expect(isEventTrigger(converted)).toBe(true);
    expect(converted).toMatchObject({ lib_key: "" });

    const updated = applyStructureToDocument(project, {
      kind: "convert",
      index: 1,
      element: converted,
    });

    expect(isEventTrigger(updated.path_elements[1])).toBe(true);
    expect(updated.ranged_constraints).toEqual([]);
  });

  it("edits scalar and ranged constraints through reversible commands", () => {
    const project = exampleProject();
    const scalar = createSetScalarConstraintCommand(
      "end_translation_tolerance_meters",
      null,
      0.03,
    );
    const withScalar = scalar.apply(project.path);
    expect(withScalar.constraints.end_translation_tolerance_meters).toBe(0.03);
    expect(
      scalar.revert(withScalar).constraints.end_translation_tolerance_meters,
    ).toBeNull();

    const add = createAddRangedConstraintCommand(
      "max_velocity_meters_per_sec",
      2,
      2,
    );
    const withRange = add.apply(project.path);
    expect(withRange.ranged_constraints).toEqual([
      {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 1,
        end_ordinal: 1,
      },
    ]);
    expect(add.revert(withRange).ranged_constraints).toEqual([]);

    const previous = {
      key: "max_velocity_meters_per_sec" as const,
      value: 2,
      start_ordinal: 1,
      end_ordinal: 2,
    };
    const rangedProject = createProjectDocument({
      project_id: "project-a",
      display_name: "Alpha",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createTranslationTarget({ x_meters: 4, y_meters: 4 }),
        ],
        ranged_constraints: [previous],
      }),
    });
    const update = createUpdateRangedConstraintCommand(0, previous, {
      ...previous,
      value: 3,
    });
    expect(update.apply(rangedProject.path).ranged_constraints[0].value).toBe(
      3,
    );

    const split = createSplitRangedConstraintCommand(0);
    const splitProject = split.apply(rangedProject.path);
    expect(splitProject.ranged_constraints).toHaveLength(2);
    expect(split.revert(splitProject).ranged_constraints).toEqual([previous]);

    const remove = createRemoveRangedConstraintCommand(0, previous);
    expect(remove.apply(rangedProject.path).ranged_constraints).toEqual([]);
  });
});

function exampleProject(): ProjectDocument {
  return createProjectDocument({
    project_id: "project-a",
    display_name: "Alpha",
    path: createPathModel({
      path_elements: [
        createTranslationTarget({ x_meters: 1, y_meters: 1 }),
        createTranslationTarget({ x_meters: 4, y_meters: 4 }),
      ],
    }),
  });
}

describe("generated constraint commands", () => {
  const generatableProject = (): ProjectDocument =>
    createProjectDocument({
      project_id: "generate-constraints",
      display_name: "Generate Constraints",
      path: createPathModel({
        path_elements: [
          createTranslationTarget({ x_meters: 1, y_meters: 1 }),
          createTranslationTarget({ x_meters: 4, y_meters: 1 }),
          createWaypoint({
            translation_target: createTranslationTarget({
              x_meters: 4,
              y_meters: 4,
              intermediate_handoff_radius_meters: 0.2,
            }),
          }),
          createTranslationTarget({ x_meters: 7, y_meters: 4 }),
        ],
      }),
    });

  const pinnedProject = (): ProjectDocument => {
    const project = generatableProject();
    const pinnedElements = project.path.path_elements.map((element) =>
      isTranslationTarget(element) || isWaypoint(element)
        ? setHandoffRadiusSource(
            element.type === "translation"
              ? { ...element, intermediate_handoff_radius_meters: 0.3 }
              : {
                  ...element,
                  translation_target: {
                    ...element.translation_target,
                    intermediate_handoff_radius_meters: 0.3,
                  },
                },
            "manual",
          )
        : element,
    );

    return {
      ...project,
      path: {
        ...project.path,
        path_elements: pinnedElements,
        ranged_constraints: [
          {
            key: "max_velocity_meters_per_sec",
            value: 2,
            start_ordinal: 1,
            end_ordinal: 4,
          },
        ],
      },
    };
  };

  const generatedProject = (): ProjectDocument => {
    const project = generatableProject();
    return {
      ...project,
      path: {
        ...seedHandoffRadii(project.path).path,
        ranged_constraints: [
          {
            key: "max_velocity_meters_per_sec",
            value: 2,
            start_ordinal: 1,
            end_ordinal: 4,
            source: "auto_velocity",
            auto_velocity: null,
          },
        ],
      },
    };
  };

  it("reports a fully pinned path as nothing to generate", () => {
    expect(canGenerateAutomaticConstraints(generatableProject().path)).toBe(
      true,
    );
    expect(canGenerateAutomaticConstraints(pinnedProject().path)).toBe(false);
  });

  it("clears generated values and keeps pinned ones", () => {
    const generated = generatedProject();
    expect(canClearAutomaticConstraints(generated.path)).toBe(true);

    const cleared = clearGeneratedAutoConstraints(generated.path);

    const reverted = cleared.path_elements[1];
    expect(
      reverted.type === "translation"
        ? reverted.intermediate_handoff_radius_meters
        : "missing",
    ).toBeNull();
    expect(getHandoffRadiusSource(reverted)).toBeNull();

    const pinned = cleared.path_elements[2];
    expect(
      pinned.type === "waypoint"
        ? pinned.translation_target.intermediate_handoff_radius_meters
        : null,
    ).toBeCloseTo(0.2, 9);
    expect(
      cleared.ranged_constraints.some(
        (constraint) => constraint.source === "auto_velocity",
      ),
    ).toBe(false);
    expect(canClearAutomaticConstraints(cleared)).toBe(false);
  });
});

describe("handoffRadiusChipsForPath", () => {
  const chipProject = (
    elements: ProjectDocument["path"]["path_elements"],
    defaultRadiusMeters = 0.45,
  ): ProjectDocument =>
    createProjectDocument({
      project_id: "handoff-radius-chips",
      display_name: "Handoff Radius Chips",
      config: {
        kinematic_constraints: {
          default_intermediate_handoff_radius_meters: defaultRadiusMeters,
        },
      },
      path: createPathModel({ path_elements: elements }),
    });

  const chipsForProject = (project: ProjectDocument) =>
    handoffRadiusChipsForPath(project.path, project.config);

  it("numbers anchors in path order and skips everything else", () => {
    const chips = chipsForProject(
      chipProject([
        createTranslationTarget({ x_meters: 1, y_meters: 1 }),
        createRotationTarget({ t_ratio: 0.5 }),
        createTranslationTarget({ x_meters: 4, y_meters: 1 }),
        createEventTrigger({ t_ratio: 0.5, lib_key: "intake" }),
        createWaypoint({
          translation_target: createTranslationTarget({
            x_meters: 4,
            y_meters: 4,
          }),
        }),
      ]),
    );

    expect(chips.map((chip) => [chip.elementIndex, chip.ordinal])).toEqual([
      [0, 1],
      [2, 2],
      [4, 3],
    ]);
  });

  it("keeps the first and interior anchors live and marks only the final anchor inert", () => {
    const chips = chipsForProject(
      chipProject([
        createTranslationTarget({ x_meters: 1, y_meters: 1 }),
        createTranslationTarget({ x_meters: 4, y_meters: 1 }),
        createTranslationTarget({ x_meters: 4, y_meters: 4 }),
        createTranslationTarget({ x_meters: 7, y_meters: 4 }),
      ]),
    );

    expect(chips.map((chip) => chip.inert)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it("classifies generated, pinned and unset radii", () => {
    const chips = chipsForProject(
      chipProject([
        setHandoffRadiusSource(
          createTranslationTarget({
            x_meters: 1,
            y_meters: 1,
            intermediate_handoff_radius_meters: 0.3,
          }),
          "auto",
        ),
        setHandoffRadiusSource(
          createTranslationTarget({
            x_meters: 4,
            y_meters: 1,
            intermediate_handoff_radius_meters: 0.32,
          }),
          "manual",
        ),
        // Untagged but valued: a file brought it in, so it counts as pinned.
        createTranslationTarget({
          x_meters: 4,
          y_meters: 4,
          intermediate_handoff_radius_meters: 0.34,
        }),
        createTranslationTarget({ x_meters: 7, y_meters: 4 }),
        // Zero is an explicit zero-distance handoff, not an inherited default.
        createTranslationTarget({
          x_meters: 7,
          y_meters: 7,
          intermediate_handoff_radius_meters: 0,
        }),
      ]),
    );

    expect(chips.map((chip) => chip.state)).toEqual([
      "auto",
      "manual",
      "manual",
      "unset",
      "manual",
    ]);
    expect(chips.map((chip) => chip.source)).toEqual([
      "auto",
      "manual",
      null,
      null,
      null,
    ]);
  });

  it("falls back to the configured default for unset radii", () => {
    const chips = chipsForProject(
      chipProject(
        [
          createTranslationTarget({
            x_meters: 1,
            y_meters: 1,
            intermediate_handoff_radius_meters: 0.3,
          }),
          createTranslationTarget({ x_meters: 4, y_meters: 1 }),
        ],
        0.6,
      ),
    );

    expect(chips.map((chip) => chip.valueMeters)).toEqual([0.3, null]);
    expect(chips.map((chip) => chip.effectiveValueMeters)).toEqual([0.3, 0.6]);
  });
});
