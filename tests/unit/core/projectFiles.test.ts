import { describe, expect, it } from "vitest";
import {
  deserializeProjectFiles,
  openProjectFiles,
  serializeProjectFiles,
  type ProjectTextFile,
} from "../../../src/core/io/projectFiles";
import { createProject } from "../../../src/core/model/project";
import {
  createPathModel,
  createRotationTarget,
  createWaypoint,
  createTranslationTarget,
  type RangedConstraint,
} from "../../../src/core/model/path";
import {
  getPathElementLinkedTargetId,
  setPathElementLinkedTargetId,
} from "../../../src/core/linkedTargets";

describe("Project file-set codec", () => {
  it.each([undefined, "forward", "backward"] as const)(
    "migrates old preview direction once, preserving the runtime override %s and private ghost pose",
    (savedDirection) => {
      const project = createProject({
        project_id: "direction-project",
        display_name: "Directions",
        paths: [
          {
            path_id: "path",
            display_name: "Path",
            file_name: "path.json",
            path: createPathModel({
              path_elements: [createTranslationTarget({ x_meters: 3 })],
              preview: {
                start_pose: { x_meters: 1, y_meters: 2, rotation_radians: 0.5 },
              },
            }),
          },
        ],
      });
      const files = serializeProjectFiles(project);
      const runtimeFile = files.find(
        (file) => file.relativePath === "paths/path.json",
      )!;
      const runtime = JSON.parse(runtimeFile.text);
      if (savedDirection === undefined) delete runtime.tank_drive_direction;
      else runtime.tank_drive_direction = savedDirection;
      runtimeFile.text = JSON.stringify(runtime);
      const metadataFile = files.find(
        (file) => file.relativePath === "project.json",
      )!;
      const metadata = JSON.parse(metadataFile.text);
      metadata.paths[0].editor_metadata.preview.tank_direction = "backward";
      metadataFile.text = JSON.stringify(metadata);
      const restored = deserializeProjectFiles(files);
      expect(restored.paths[0].path.tank_drive_direction).toBe(
        savedDirection ?? "backward",
      );
      expect(restored.paths[0].path.preview).toEqual(
        project.paths[0].path.preview,
      );
      const exported = serializeProjectFiles(restored);
      expect(
        exported.some((file) => file.text.includes('"tank_direction"')),
      ).toBe(false);
      const robot = JSON.parse(
        exported.find((file) => file.relativePath === "paths/path.json")!.text,
      );
      expect(robot.tank_drive_direction).toBe(savedDirection ?? "backward");
      expect(robot).not.toHaveProperty("preview");
      expect(serializeProjectFiles(deserializeProjectFiles(exported))).toEqual(
        exported,
      );
      // Direction-only metadata becomes empty, not a rejected or duplicate private value.
      delete metadata.paths[0].editor_metadata.preview.start_pose;
      metadataFile.text = JSON.stringify(metadata);
      const directionOnly = deserializeProjectFiles(files);
      expect(directionOnly.paths[0].path.preview).toBeUndefined();
      expect(
        serializeProjectFiles(directionOnly).find(
          (file) => file.relativePath === "project.json",
        )!.text,
      ).not.toContain('"preview"');
    },
  );

  it("defaults legacy runtime paths to forward and gives invalid directions file context", () => {
    const files = [
      { relativePath: "config.json", text: "{}" },
      {
        relativePath: "paths/Score Left.json",
        text: JSON.stringify({
          path_elements: {
            field_center: [{ type: "translation", x_meters: 2, y_meters: 1 }],
          },
        }),
      },
    ];
    expect(
      JSON.parse(
        serializeProjectFiles(deserializeProjectFiles(files)).find(
          (file) => file.relativePath === "paths/Score Left.json",
        )!.text,
      ).tank_drive_direction,
    ).toBe("forward");
    for (const invalid of ["reverse", "FORWARD", "", null, 1, false, {}]) {
      const raw = JSON.parse(files[1].text);
      raw.tank_drive_direction = invalid;
      expect(() =>
        deserializeProjectFiles([
          files[0],
          { ...files[1], text: JSON.stringify(raw) },
        ]),
      ).toThrow(
        'Score Left.json.tank_drive_direction: expected "forward" or "backward"',
      );
    }
  });

  it("preserves handoff choices and preview preferences without exporting preview data to robot files", () => {
    const project = createProject({
      project_id: "handoff-project",
      display_name: "Handoff project",
      config: {
        gui: { robot: { drive_type: "tank" } },
        kinematic_constraints: { default_handoff_mode: "progress" },
      },
      paths: [
        {
          path_id: "handoffs",
          display_name: "Handoffs",
          file_name: "handoffs.json",
          path: createPathModel({
            handoff_mode: "radius",
            ranged_constraints: [
              {
                key: "max_velocity_meters_per_sec",
                value: 2.0300000000000002,
                start_ordinal: 1,
                end_ordinal: 3,
                source: "auto_velocity",
                auto_velocity: {
                  velocity_safety_factor: 1,
                  acceleration_safety_factor: 1,
                },
              },
            ],
            tank_drive_direction: "backward",
            preview: {
              start_pose: { x_meters: 1, y_meters: 2, rotation_radians: 0.5 },
            },
            path_elements: [
              createTranslationTarget({
                x_meters: 0,
                intermediate_handoff_radius_meters: 0.45,
              }),
              createWaypoint({
                translation_target: createTranslationTarget({
                  x_meters: 2,
                  handoff_mode: "progress",
                  intermediate_handoff_radius_meters: 0.3,
                }),
              }),
              createTranslationTarget({
                x_meters: 4,
                intermediate_handoff_radius_meters: 0.45,
              }),
            ],
          }),
        },
      ],
    });
    const files = serializeProjectFiles(project);
    const restored = deserializeProjectFiles(files);
    expect(restored.config.kinematic_constraints.default_handoff_mode).toBe(
      "progress",
    );
    expect(restored.paths[0].path.handoff_mode).toBe("radius");
    expect(restored.config.gui.robot.drive_type).toBe("tank");
    expect(restored.paths[0].path.tank_drive_direction).toBe("backward");
    expect(
      JSON.parse(
        files.find((file) => file.relativePath === "paths/handoffs.json")!.text,
      ).tank_drive_direction,
    ).toBe("backward");
    expect(restored.paths[0].path.preview).toEqual(
      project.paths[0].path.preview,
    );
    for (const file of files.filter(
      (file) => file.relativePath !== "project.json",
    )) {
      expect(file.text).not.toMatch(/tank_direction|start_pose|drive_type/);
    }
    expect(restored.paths[0].path.path_elements[1]).toMatchObject({
      translation_target: {
        handoff_mode: "progress",
        intermediate_handoff_radius_meters: 0.3,
      },
    });
    expect(restored.paths[0].path.path_elements[0]).not.toHaveProperty(
      "handoff_mode",
    );
    expect(serializeProjectFiles(restored)).toEqual(files);
    const legacyPrecision = structuredClone(files);
    const metadataFile = legacyPrecision.find(
      (file) => file.relativePath === "project.json",
    )!;
    const oldMetadata = JSON.parse(metadataFile.text);
    oldMetadata.paths[0].editor_metadata.ranged_constraints[0].value = 2.0300000000000002;
    metadataFile.text = JSON.stringify(oldMetadata);
    expect(openProjectFiles(legacyPrecision).damage).toBeNull();
    expect(openProjectFiles(legacyPrecision).project).toEqual(restored);
  });

  it("round-trips blank grid dimensions without image preferences or metadata damage", () => {
    const project = createProject({
      project_id: "grid-project",
      display_name: "Grid Project",
      paths: [],
      config: {
        gui: {
          field: {
            selected_field_id: "frc2025-reefscape",
            grid_size_meters: { length_meters: 12, width_meters: 6 },
          },
        },
      },
    });
    const opened = openProjectFiles(serializeProjectFiles(project));
    expect(opened.damage).toBeNull();
    expect(opened.project.config.gui.field.grid_size_meters).toEqual({
      length_meters: 12,
      width_meters: 6,
    });
    expect(opened.project.config.gui.field.selected_field_id).toBe(
      "frc2026-rebuilt",
    );
  });
  it("round-trips durable Project data while preserving meaningful order", () => {
    const linkedElement = setPathElementLinkedTargetId(
      createTranslationTarget({
        x_meters: 5,
        y_meters: 6,
        intermediate_handoff_radius_meters: 0.45,
      }),
      "target-z",
    );
    const project = createProject({
      project_id: "project-stable-id",
      display_name: "Competition Autos",
      config: {
        gui: {
          robot: { length_meters: 0.91, width_meters: 0.83 },
          protrusions: {
            enabled: true,
            distance_meters: 0.24,
            side: "front",
            default_state: "shown",
            show_on_event_keys: ["intake", "score"],
            hide_on_event_keys: ["stow"],
          },
        },
        kinematic_constraints: {
          default_max_velocity_meters_per_sec: 5.1,
          default_auto_velocity_velocity_safety_factor: 0.75,
          default_auto_velocity_acceleration_safety_factor: 0.65,
          default_auto_velocity_merge_tolerance_meters_per_sec: 0.22,
        },
      },
      paths: [
        {
          path_id: "path-z",
          display_name: "Zeta Auto",
          file_name: "zeta.json",
          path: createPathModel({ path_elements: [linkedElement] }),
        },
        {
          path_id: "path-a",
          display_name: "Alpha Auto",
          file_name: "alpha.json",
          path: createPathModel(),
        },
      ],
      path_groups: [
        {
          group_id: "group-z",
          display_name: "Zeta Group",
          path_ids: ["path-z", "path-a"],
        },
        {
          group_id: "group-a",
          display_name: "Alpha Group",
          path_ids: ["path-a"],
        },
      ],
      linked_targets: [
        {
          target_id: "target-z",
          display_name: "Zeta Target",
          kind: "translation",
          x_meters: 5,
          y_meters: 6,
        },
        {
          target_id: "target-a",
          display_name: "Alpha Target",
          kind: "waypoint",
          x_meters: 1,
          y_meters: 2,
          rotation_radians: 0.3,
          locked: true,
        },
      ],
    });

    const files = serializeProjectFiles(project);
    const restored = deserializeProjectFiles(files);

    expect(restored.project_id).toBe(project.project_id);
    expect(restored.display_name).toBe(project.display_name);
    expect(restored.paths.map((path) => path.path_id)).toEqual([
      "path-z",
      "path-a",
    ]);
    expect(restored.path_groups).toEqual(project.path_groups);
    expect(restored.linked_targets.map((target) => target.target_id)).toEqual([
      "target-z",
      "target-a",
    ]);
    expect(
      getPathElementLinkedTargetId(restored.paths[0]?.path.path_elements[0]),
    ).toBe("target-z");
    expect(restored.config).toMatchObject({
      gui: {
        robot: { length_meters: 0.91, width_meters: 0.83 },
        protrusions: {
          enabled: true,
          distance_meters: 0.24,
          side: "front",
          default_state: "shown",
        },
      },
      kinematic_constraints: {
        default_max_velocity_meters_per_sec: 5.1,
        default_auto_velocity_velocity_safety_factor: 0.75,
        default_auto_velocity_acceleration_safety_factor: 0.65,
        default_auto_velocity_merge_tolerance_meters_per_sec: 0.22,
      },
    });
    expect(serializeProjectFiles(restored)).toEqual(files);
  });

  it("writes only the project.json whitelist", () => {
    const project = createProject({
      project_id: "project-1",
      display_name: "Robot Autos",
      config: {
        gui: {
          field: { selected_field_id: "frc2025-reefscape" },
        },
      },
      paths: [
        {
          path_id: "path-1",
          display_name: "Auto",
          file_name: "auto.json",
          path: createPathModel({
            path_elements: [
              setPathElementLinkedTargetId(
                createTranslationTarget({ x_meters: 1, y_meters: 2 }),
                "target-1",
              ),
            ],
          }),
        },
      ],
      linked_targets: [
        {
          target_id: "target-1",
          display_name: "Pickup",
          kind: "translation",
          x_meters: 1,
          y_meters: 2,
        },
      ],
    });
    const projectWithSessionData = {
      ...project,
      active_path_id: "path-1",
      active_path_group_id: "group-1",
      undo_history: ["private-session-state"],
      storage_location: "/Users/example/autos",
    };

    const files = serializeProjectFiles(projectWithSessionData);
    const configText = requiredFile(files, "config.json").text;
    const projectText = requiredFile(files, "project.json").text;
    const pathText = requiredFile(files, "paths/auto.json").text;
    const metadata = JSON.parse(projectText) as Record<string, unknown>;
    const editorConfig = metadata.editor_config as {
      gui: Record<string, unknown>;
      kinematic_constraints: Record<string, unknown>;
    };

    expect(Object.keys(metadata)).toEqual([
      "schema_version",
      "project_id",
      "display_name",
      "editor_config",
      "paths",
      "path_groups",
      "linked_targets",
    ]);
    expect(Object.keys(editorConfig.gui)).toEqual(["robot", "protrusions"]);
    expect(Object.keys(editorConfig.kinematic_constraints)).toEqual([
      "default_auto_velocity_velocity_safety_factor",
      "default_auto_velocity_acceleration_safety_factor",
      "default_auto_velocity_merge_tolerance_meters_per_sec",
    ]);
    expect(projectText).not.toContain("selected_field_id");
    expect(projectText).not.toContain("custom_fields");
    expect(projectText).not.toContain("active_path");
    expect(projectText).not.toContain("undo_history");
    expect(projectText).not.toContain("storage_location");
    expect(configText).not.toContain("gui");
    expect(configText).not.toContain("auto_velocity");
    expect(pathText).not.toContain("linked_target");
    expect(projectText).not.toContain("path_elements");
    expect(projectText).toContain('"linked_targets"');
  });

  it("reconstructs runtime-only files with supplied or generated stable IDs without writing", () => {
    const source = createProject({
      project_id: "discarded-source-id",
      display_name: "Source",
      paths: [
        {
          path_id: "discarded-z",
          display_name: "Z",
          file_name: "zeta.json",
          path: createPathModel(),
        },
        {
          path_id: "discarded-a",
          display_name: "A",
          file_name: "alpha.json",
          path: createPathModel(),
        },
      ],
    });
    const runtimeFiles = serializeProjectFiles(source).filter(
      (file) => file.relativePath !== "project.json",
    );
    const before = structuredClone(runtimeFiles);

    const supplied = deserializeProjectFiles(runtimeFiles, {
      fallbackProjectId: "generated-project-id",
      fallbackDisplayName: "Recovered Autos",
      fallbackPathId: (fileName) => `generated-${fileName}`,
    });

    expect(supplied).toMatchObject({
      project_id: "generated-project-id",
      display_name: "Recovered Autos",
      path_groups: [],
      linked_targets: [],
    });
    expect(
      supplied.paths.map((path) => [path.path_id, path.file_name]),
    ).toEqual([
      ["generated-alpha.json", "alpha.json"],
      ["generated-zeta.json", "zeta.json"],
    ]);
    expect(runtimeFiles).toEqual(before);
    expect(
      runtimeFiles.some((file) => file.relativePath === "project.json"),
    ).toBe(false);

    const generated = deserializeProjectFiles(runtimeFiles);
    expect(generated.project_id).toMatch(/^workspace-/);
    expect(generated.paths.every((path) => /^path-/.test(path.path_id))).toBe(
      true,
    );
  });

  it("produces deterministic ordered text with BLine runtime precision", () => {
    const project = createProject({
      project_id: "project-deterministic",
      display_name: "Deterministic",
      config: {
        kinematic_constraints: {
          default_max_velocity_meters_per_sec: 1.234565,
        },
      },
      paths: [
        {
          path_id: "path-b",
          display_name: "B",
          file_name: "b.json",
          path: createPathModel({
            path_elements: [
              createTranslationTarget({
                x_meters: 1.234565,
                y_meters: -1.234565,
              }),
            ],
          }),
        },
        {
          path_id: "path-a",
          display_name: "A",
          file_name: "a.json",
          path: createPathModel(),
        },
      ],
    });

    const first = serializeProjectFiles(project);
    const second = serializeProjectFiles(structuredClone(project));

    expect(second).toEqual(first);
    expect(first.map((file) => file.relativePath)).toEqual([
      "config.json",
      "project.json",
      "paths/b.json",
      "paths/a.json",
    ]);
    expect(requiredFile(first, "config.json").text).toContain("1.23457");
    expect(requiredFile(first, "paths/b.json").text).toContain(
      '"x_meters": 1.23457',
    );
    expect(requiredFile(first, "paths/b.json").text).toContain(
      '"y_meters": -1.23457',
    );
    expect(requiredFile(first, "project.json").text).toMatch(
      /^\{\n  "schema_version": 2,\n  "project_id": "project-deterministic",/,
    );
  });

  it("opens runtime content without rewriting malformed Project metadata", () => {
    const files = serializeProjectFiles(
      createProject({
        project_id: "project-damaged",
        display_name: "Damaged",
        paths: [
          {
            path_id: "path-1",
            display_name: "Auto",
            file_name: "auto.json",
            path: createPathModel(),
          },
        ],
      }),
    ).map((file) =>
      file.relativePath === "project.json"
        ? { ...file, text: "{<<<<<<< HEAD\n" }
        : file,
    );

    const opened = openProjectFiles(files, {
      fallbackProjectId: "recovered-project",
      fallbackDisplayName: "Recovered",
      fallbackPathId: () => "recovered-path",
    });

    expect(opened.project).toMatchObject({
      project_id: "recovered-project",
      display_name: "Recovered",
      paths: [{ path_id: "recovered-path", file_name: "auto.json" }],
    });
    expect(opened.damage).toEqual({
      sourcePath: "project.json",
      message: expect.any(String),
      rawText: "{<<<<<<< HEAD\n",
    });
    expect(
      files.find((file) => file.relativePath === "project.json")?.text,
    ).toBe("{<<<<<<< HEAD\n");
  });

  it("treats an unlisted runtime path as damaged metadata", () => {
    const files = canonicalFiles();
    const rawProject = requiredFile(files, "project.json").text;
    const extraPath = {
      relativePath: "paths/extra.json",
      text: requiredFile(files, "paths/auto.json").text,
    };

    const opened = openProjectFiles([...files, extraPath], {
      fallbackProjectId: "recovered-project",
      fallbackDisplayName: "Recovered",
      fallbackPathId: (fileName) => `recovered-${fileName}`,
    });

    expect(opened.damage).toMatchObject({
      sourcePath: "project.json",
      message: expect.stringContaining("not listed"),
      rawText: rawProject,
    });
    expect(opened.project.paths.map((path) => path.file_name)).toEqual([
      "auto.json",
      "extra.json",
    ]);
  });

  it("rejects missing and case-colliding runtime path files", () => {
    const files = canonicalFiles();
    const withoutPath = files.filter(
      (file) => file.relativePath !== "paths/auto.json",
    );
    expect(openProjectFiles(withoutPath).damage?.message).toContain(
      "missing paths/auto.json",
    );

    const duplicate = {
      relativePath: "paths/AUTO.json",
      text: requiredFile(files, "paths/auto.json").text,
    };
    expect(() => deserializeProjectFiles([...files, duplicate])).toThrow(
      "case-colliding managed Project file",
    );
  });

  it("rejects duplicate normalized envelope files before indexing them", () => {
    const files = canonicalFiles();
    const cases: ProjectTextFile[] = [
      {
        relativePath: "./CONFIG.JSON",
        text: "{}\n",
      },
      {
        relativePath: "PROJECT.JSON",
        text: "{}\n",
      },
      {
        relativePath: "paths\\AUTO.json",
        text: "{}\n",
      },
    ];

    for (const duplicate of cases) {
      expect(() => deserializeProjectFiles([...files, duplicate])).toThrow(
        `Duplicate or case-colliding managed Project file ${normalizeTestPath(duplicate.relativePath)}`,
      );
    }
  });

  it("strictly validates the canonical project.json whitelist", () => {
    const cases: Array<(metadata: Record<string, unknown>) => void> = [
      (metadata) => {
        metadata.active_path_id = "path-1";
      },
      (metadata) => {
        const editorConfig = metadata.editor_config as Record<string, unknown>;
        editorConfig.selected_field_id = "frc2025-reefscape";
      },
      (metadata) => {
        const paths = metadata.paths as Array<Record<string, unknown>>;
        paths[0]!.file_name = "../auto.json";
      },
      (metadata) => {
        const targets = metadata.linked_targets as Array<
          Record<string, unknown>
        >;
        targets[0]!.x_meters = "1";
      },
    ];

    for (const mutate of cases) {
      const files = canonicalFiles({ withLinkedTarget: true });
      const metadata = JSON.parse(
        requiredFile(files, "project.json").text,
      ) as Record<string, unknown>;
      mutate(metadata);
      const rawText = `${JSON.stringify(metadata, null, 2)}\n`;
      const damagedFiles = replaceProjectMetadata(files, rawText);

      expect(openProjectFiles(damagedFiles).damage).toMatchObject({
        sourcePath: "project.json",
        rawText,
      });
    }
  });

  it("rejects duplicate identities and dangling references", () => {
    const cases: Array<(metadata: Record<string, unknown>) => void> = [
      (metadata) => {
        const paths = metadata.paths as Array<Record<string, unknown>>;
        paths.push({
          path_id: "PATH-1",
          display_name: "Duplicate",
          file_name: "duplicate.json",
        });
      },
      (metadata) => {
        const groups = metadata.path_groups as Array<Record<string, unknown>>;
        groups.push({
          group_id: "group-1",
          display_name: "Bad Group",
          path_ids: ["missing-path"],
        });
      },
      (metadata) => {
        const paths = metadata.paths as Array<Record<string, unknown>>;
        paths[0]!.linked_targets = [
          { element_index: 0, target_id: "missing-target" },
        ];
      },
    ];

    for (const mutate of cases) {
      const files = canonicalFiles();
      const metadata = JSON.parse(
        requiredFile(files, "project.json").text,
      ) as Record<string, unknown>;
      mutate(metadata);
      const opened = openProjectFiles(
        replaceProjectMetadata(files, `${JSON.stringify(metadata, null, 2)}\n`),
      );
      expect(opened.damage?.sourcePath).toBe("project.json");
    }
  });

  it("round-trips generated ownership metadata through project.json", () => {
    const files = editorMetadataFiles();
    const metadata = JSON.parse(requiredFile(files, "project.json").text) as {
      paths: Array<{
        editor_metadata: {
          ranged_constraints: Array<{
            key: string;
            auto_velocity?: { velocity_safety_factor: number };
          }>;
        };
      }>;
    };
    const restored = deserializeProjectFiles(files);

    expect(
      metadata.paths[0]!.editor_metadata.ranged_constraints.map(
        (constraint) => constraint.key,
      ),
    ).toEqual([
      "max_velocity_meters_per_sec",
      "max_velocity_meters_per_sec",
      "max_velocity_deg_per_sec",
    ]);
    expect(
      metadata.paths[0]!.editor_metadata.ranged_constraints[0]?.auto_velocity,
    ).toMatchObject({ velocity_safety_factor: 0.8 });
    expect(
      restored.paths[0]!.path.ranged_constraints[0]?.auto_velocity,
    ).not.toBeNull();
    expect(serializeProjectFiles(restored)).toEqual(files);
  });

  it("rejects generated metadata that cannot be applied losslessly", () => {
    const cases: Array<(metadata: Record<string, unknown>) => void> = [
      (metadata) => {
        const ranged = metadata.ranged_constraints as Array<
          Record<string, unknown>
        >;
        ranged[0]!.start_ordinal = 99;
        ranged[0]!.end_ordinal = 99;
      },
      (metadata) => {
        const ranged = metadata.ranged_constraints as Array<
          Record<string, unknown>
        >;
        ranged[1] = structuredClone(ranged[0]!);
      },
      (metadata) => {
        const ranged = metadata.ranged_constraints as unknown[];
        metadata.ranged_constraints = [...ranged].reverse();
      },
    ];

    for (const mutate of cases) {
      const files = editorMetadataFiles();
      const metadata = JSON.parse(requiredFile(files, "project.json").text) as {
        paths: Array<{ editor_metadata: Record<string, unknown> }>;
      };
      mutate(metadata.paths[0]!.editor_metadata);

      const opened = openProjectFiles(
        replaceProjectMetadata(files, `${JSON.stringify(metadata, null, 2)}\n`),
      );
      expect(opened.damage?.sourcePath).toBe("project.json");
    }
  });
});

function editorMetadataFiles(): ProjectTextFile[] {
  const rangedConstraints: RangedConstraint[] = [
    {
      key: "max_velocity_deg_per_sec",
      value: 3.5,
      start_ordinal: 1,
      end_ordinal: 1,
      source: "auto_velocity",
      auto_velocity: {
        velocity_safety_factor: 0.85,
        acceleration_safety_factor: 0.75,
        merge_tolerance_meters_per_sec: 0.15,
      },
    },
    {
      key: "max_velocity_meters_per_sec",
      value: 1.5,
      start_ordinal: 1,
      end_ordinal: 1,
      source: "auto_velocity",
      auto_velocity: {
        velocity_safety_factor: 0.8,
        acceleration_safety_factor: 0.7,
        merge_tolerance_meters_per_sec: 0.2,
      },
    },
    {
      key: "max_velocity_meters_per_sec",
      value: 2.5,
      start_ordinal: 2,
      end_ordinal: 2,
      source: "auto_velocity",
      auto_velocity: {
        velocity_safety_factor: 0.9,
        acceleration_safety_factor: 0.6,
        merge_tolerance_meters_per_sec: 0.1,
      },
    },
  ];
  return serializeProjectFiles(
    createProject({
      project_id: "project-editor-metadata",
      display_name: "Editor Metadata",
      paths: [
        {
          path_id: "path-editor-metadata",
          display_name: "Auto",
          file_name: "auto.json",
          path: createPathModel({
            path_elements: [
              createTranslationTarget({
                intermediate_handoff_radius_meters: 0.45,
                handoff_radius_source: "manual",
              }),
              createTranslationTarget({
                intermediate_handoff_radius_meters: 0.45,
                handoff_radius_source: "auto",
              }),
              createRotationTarget(),
            ],
            ranged_constraints: rangedConstraints,
          }),
        },
      ],
    }),
  );
}

function canonicalFiles(
  options: { withLinkedTarget?: boolean } = {},
): ProjectTextFile[] {
  const element = createTranslationTarget({ x_meters: 1, y_meters: 2 });
  return serializeProjectFiles(
    createProject({
      project_id: "project-1",
      display_name: "Project",
      paths: [
        {
          path_id: "path-1",
          display_name: "Auto",
          file_name: "auto.json",
          path: createPathModel({
            path_elements: [
              options.withLinkedTarget
                ? setPathElementLinkedTargetId(element, "target-1")
                : element,
            ],
          }),
        },
      ],
      linked_targets: options.withLinkedTarget
        ? [
            {
              target_id: "target-1",
              display_name: "Target",
              kind: "translation",
              x_meters: 1,
              y_meters: 2,
            },
          ]
        : [],
    }),
  );
}

function replaceProjectMetadata(
  files: readonly ProjectTextFile[],
  text: string,
): ProjectTextFile[] {
  return files.map((file) =>
    file.relativePath === "project.json" ? { ...file, text } : file,
  );
}

function normalizeTestPath(relativePath: string): string {
  return relativePath.replaceAll("\\", "/").replace(/^\.\//, "");
}

function requiredFile(
  files: readonly ProjectTextFile[],
  relativePath: string,
): ProjectTextFile {
  const file = files.find(
    (candidate) => candidate.relativePath === relativePath,
  );
  if (!file) {
    throw new Error(`Missing test file ${relativePath}`);
  }
  return file;
}
