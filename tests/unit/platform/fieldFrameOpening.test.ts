import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { FieldFrameAnswer } from "../../../src/core/io/fieldFrame";
import { markOnly } from "../../../src/core/io/fieldFrameFiles";
import { autoVelocityStatusForPath } from "../../../src/core/constraints/autoVelocityApply";
import { createProject, type Project } from "../../../src/core/model/project";
import type { PathElementEdit } from "../../../src/core/model/projectPathEdits";
import {
  browserWebCapabilities,
  tauriCapabilities,
} from "../../../src/env/capabilities";
import {
  createProjectIoService,
  ProjectImportCancelledError,
  type FieldFrameConversion,
  type FieldFrameGate,
  type FieldFrameRequest,
  type ProjectIoWorkspace,
} from "../../../src/platform/projectIo";
import {
  createBrowserAutosaveRecoveryJournal,
  restoreAutosaveRecoveryJournal,
  type BrowserRecoveryLockManager,
} from "../../../src/platform/projectLifecycle";
import {
  createProjectStore,
  type ProjectStore,
} from "../../../src/state/projectStore";
import { MemoryStorage } from "../support/browserStorageFakes";

const rebuiltField = { length_meters: 16.54, width_meters: 8.07 };
const fromBlueCorner: FieldFrameAnswer = {
  frame: "blue-corner",
  field: rebuiltField,
};

describe("opening projects saved by v1.0.0", () => {
  it("asks once, converts the paths, and never converts them again", async () => {
    const storage = savedByV1();
    const gate = new ScriptedGate(fromBlueCorner);

    const opened = await service(storage, gate).initialize();

    expect(anchors(opened?.project)).toEqual(convertedAnchors);
    expect(opened?.persistenceDamage).toBeFalsy();
    expect(gate.requests).toMatchObject([
      { pathCount: 1, sourceName: "Sample Project" },
    ]);
    expect(gate.conversions).toHaveLength(1);

    const later = new ScriptedGate(null);
    const reopened = await service(storage, later).initialize();
    expect(anchors(reopened?.project)).toEqual(convertedAnchors);
    expect(later.requests).toEqual([]);
    expect(later.conversions).toEqual([]);
  });

  it("keeps generated speed limits current after converting", async () => {
    const opened = await service(
      savedByV1(),
      new ScriptedGate(fromBlueCorner),
    ).initialize();
    const path = opened!.project.paths[0].path;
    expect(
      path.ranged_constraints.some(({ source }) => source === "auto_velocity"),
    ).toBe(true);
    expect(autoVelocityStatusForPath(path, opened!.project.config).stale).toBe(
      false,
    );
  });

  it("keeps the original files byte for byte after converting and saving", async () => {
    const storage = savedByV1();
    const io = service(storage, new ScriptedGate(fromBlueCorner));
    const opened = await io.initialize();
    await io.saveWorkspace(
      opened!,
      { ...opened!.project, display_name: "Renamed" },
      opened!.version,
    );

    const original = await io.exportOriginalProject(opened!.handle.storageId);

    expect(original?.kind).toBe("folder");
    if (original?.kind !== "folder") return;
    const files = await Promise.all(
      original.folder.files.map(async ({ relativePath, blob }) => ({
        relativePath,
        text: await blob.text(),
      })),
    );
    expect(files).toEqual(savedRecord().files);
  });

  it("leaves the project alone when a second tab answers later", async () => {
    const storage = savedByV1();
    const second = slowTab(storage);
    await second.asked;
    await service(storage, new ScriptedGate(fromBlueCorner)).initialize();

    second.answer({ frame: "field-center" });

    expect(anchors((await second.opened)?.project)).toEqual(convertedAnchors);
    expect(second.gate.conversions).toEqual([]);
    expect(
      storage.getItem(recordKey.replace(":workspace:", ":original:")),
    ).toBe(browserStorage[recordKey]);
  });

  it("changes nothing when the user picks Not now", async () => {
    const storage = savedByV1();
    const io = service(storage, new ScriptedGate(null));
    const [summary] = await io.listWorkspaces();

    await expect(io.openWorkspace(summary.id)).resolves.toBeNull();

    expect(storage.getItem(recordKey)).toBe(browserStorage[recordKey]);
    await expect(io.exportOriginalProject(summary.id)).resolves.toBeNull();
  });

  it.each(["bline-web:original:", "bline-web:workspace:"])(
    "says so and keeps the project as it was when there is no room to write %s",
    async (fullFor) => {
      const storage = savedByV1();
      storage.setItem(
        recordKey.replace(":workspace:", ":original:"),
        "kept from an earlier conversion",
      );
      const before = storedEntries(storage);
      const write = storage.setItem.bind(storage);
      const full = vi
        .spyOn(storage, "setItem")
        .mockImplementation((key, value) => {
          if (key.startsWith(fullFor) && value.startsWith("{")) {
            throw new DOMException("Full", "QuotaExceededError");
          }
          write(key, value);
        });
      const gate = new ScriptedGate(fromBlueCorner);

      await expect(service(storage, gate).initialize()).rejects.toThrow(
        "“Sample Project” wasn’t converted. This browser’s storage is full.",
      );
      expect(new Map(storedEntries(storage))).toEqual(new Map(before));
      expect(gate.conversions).toEqual([]);

      full.mockRestore();
      const opened = await service(storage, gate).initialize();
      expect(anchors(opened?.project)).toEqual(convertedAnchors);
    },
  );

  it("refuses to open the project when there is nobody to ask", async () => {
    const storage = savedByV1();
    const io = createProjectIoService(browserWebCapabilities, {
      browser: { storage },
    });
    const [summary] = await io.listWorkspaces();
    await expect(io.openWorkspace(summary.id)).rejects.toThrow(
      "don’t say which field coordinates they use",
    );
    expect(storage.getItem(recordKey)).toBe(browserStorage[recordKey]);
  });

  it("keeps the numbers when the user says they are already from the center", async () => {
    const opened = await service(
      savedByV1(),
      new ScriptedGate({ frame: "field-center" }),
    ).initialize();
    expect(anchors(opened?.project)).toEqual(originalAnchors);
  });
});

describe("importing files saved by v1.0.0", () => {
  it("converts an archive and exports it so that it opens without a question", async () => {
    const gate = new ScriptedGate(fromBlueCorner);
    const io = service(new MemoryStorage(), gate);
    const imported = await io.importProjectArchive(
      null,
      file("project.bline-project.json", fixture("archive.json")),
    );
    expect(anchors(imported.workspace.project)).toEqual(convertedAnchors);
    expect(gate.conversions).toHaveLength(1);

    const exported = await io.exportProjectArchive(imported.workspace.project);
    const later = new ScriptedGate(null);
    const again = await service(
      new MemoryStorage(),
      later,
    ).importProjectArchive(
      null,
      file("again.bline-project.json", await exported.text()),
    );
    expect(anchors(again.workspace.project)).toEqual(convertedAnchors);
    expect(later.requests).toEqual([]);
  });

  it("converts a folder and exports it so that it opens without a question", async () => {
    const io = service(new MemoryStorage(), new ScriptedGate(fromBlueCorner));
    const imported = await io.importProjectFolder(
      null,
      folderFiles("original-coordinates"),
    );
    expect(anchors(imported.workspace.project)).toEqual(convertedAnchors);

    const exported = await io.exportProjectFolder(imported.workspace.project);
    const later = new ScriptedGate(null);
    const again = await service(new MemoryStorage(), later).importProjectFolder(
      null,
      await Promise.all(
        exported.files.map(async ({ relativePath, blob }) =>
          file(`autos/${relativePath}`, await blob.text()),
        ),
      ),
    );
    expect(anchors(again.workspace.project)).toEqual(convertedAnchors);
    expect(later.requests).toEqual([]);
  });

  it.each(["pathgroups.json", ".bline-web/state.json"])(
    "imports a folder whose unused %s cannot be read",
    async (name) => {
      const imported = await service(
        new MemoryStorage(),
        new ScriptedGate(fromBlueCorner),
      ).importProjectFolder(null, [
        ...folderFiles(),
        file(`autos/${name}`, ""),
      ]);

      expect(anchors(imported.workspace.project)).toEqual(convertedAnchors);
    },
  );

  it.each(["paths/Sample Path.json", "config.json", "project.json"])(
    "names %s when it cannot be read",
    async (name) => {
      const gate = new ScriptedGate(fromBlueCorner);
      const files = folderFiles().map((entry) =>
        entry.webkitRelativePath === `autos/${name}`
          ? file(`autos/${name}`, '{"path_elements": [')
          : entry,
      );

      await expect(
        service(new MemoryStorage(), gate).importProjectFolder(null, files),
      ).rejects.toMatchObject({
        name: "ProjectImportValidationError",
        message: `“${name}” can’t be read. Nothing was imported.`,
      });
      expect(gate.requests).toEqual([]);
    },
  );

  it("converts one path, and exports it so that it imports without a question", async () => {
    const io = service(new MemoryStorage(), new ScriptedGate(fromBlueCorner));
    const { project } = await io.createWorkspace();
    const next = await io.importPath(
      project,
      file("Sample Path.json", fixture("path.json")),
    );
    expect(anchors(next)).toEqual(convertedAnchors);

    const exported = await io.exportPath(next, next.paths.at(-1)!.path_id);
    const later = new ScriptedGate(null);
    const again = await service(new MemoryStorage(), later).importPath(
      project,
      file("Sample Path.json", await exported.text()),
    );
    expect(anchors(again)).toEqual(convertedAnchors);
    expect(later.requests).toEqual([]);
  });

  it("imports nothing when the user picks Not now", async () => {
    const storage = new MemoryStorage();
    const gate = new ScriptedGate(null);
    const io = service(storage, gate);
    await expect(
      io.importProjectArchive(
        null,
        file("project.bline-project.json", fixture("archive.json")),
      ),
    ).rejects.toBeInstanceOf(ProjectImportCancelledError);
    expect(storage.length).toBe(0);
    expect(gate.conversions).toEqual([]);
  });

  it("refuses a frame it does not know instead of opening an empty path", async () => {
    const io = service(new MemoryStorage(), new ScriptedGate(fromBlueCorner));
    const { project } = await io.createWorkspace();
    await expect(
      io.importPath(
        project,
        file("Future.json", '{"path_elements":{"some_other_frame":[]}}'),
      ),
    ).rejects.toThrow();
  });
});

describe("desktop autos folders saved by v1.0.0", () => {
  it("copies the originals aside before replacing the folder", async () => {
    const folder = new DesktopFolder(savedRecord().files);
    const gate = new ScriptedGate(fromBlueCorner);
    const opened = await createProjectIoService(tauriCapabilities, {
      tauri: { invoke: folder.invoke },
      fieldFrameGate: gate,
    }).initialize();

    expect(anchors(opened?.project)).toEqual(convertedAnchors);
    expect(folder.changes).toEqual([
      "storage_preserve_original_project_files",
      "storage_write_project_files",
    ]);
    expect(gate.conversions[0].original).toEqual({
      kind: "folder",
      directoryPath: "/team/autos/original-coordinates",
    });
    expect(JSON.parse(folder.text("project.json")).schema_version).toBe(2);
    expect(
      JSON.parse(folder.text("paths/Sample Path.json")).path_elements,
    ).toHaveProperty("field_center");
  });

  it("asks with the project's own ID, so its saved field can be found", async () => {
    const gate = new ScriptedGate(null);
    await createProjectIoService(tauriCapabilities, {
      tauri: { invoke: new DesktopFolder(savedRecord().files).invoke },
      fieldFrameGate: gate,
    }).initialize();

    expect(gate.requests).toMatchObject([
      {
        sourceId: "/team/autos",
        storedProjectId: browserStorage["bline-web:current-workspace"],
        recordedField: {
          projectId: browserStorage["bline-web:current-workspace"],
          fieldId: null,
        },
      },
    ]);
  });

  it("asks again after the folder could not be written", async () => {
    const folder = new DesktopFolder(savedRecord().files);
    let failing = true;
    const gate = new ScriptedGate(fromBlueCorner);
    const io = createProjectIoService(tauriCapabilities, {
      tauri: {
        invoke: async <T>(command: string, args?: Record<string, unknown>) => {
          if (failing && command === "storage_write_project_files") {
            throw new Error("The disk is full.");
          }
          return folder.invoke<T>(command, args);
        },
      },
      fieldFrameGate: gate,
    });

    await expect(io.initialize()).rejects.toThrow(
      "“autos” wasn’t converted. The disk is full.",
    );
    expect(JSON.parse(folder.text("project.json")).schema_version).toBe(1);
    expect(gate.conversions).toEqual([]);

    failing = false;
    const opened = await io.initialize();
    expect(gate.requests).toHaveLength(2);
    expect(gate.conversions).toHaveLength(1);
    expect(anchors(opened?.project)).toEqual(convertedAnchors);
    expect(JSON.parse(folder.text("project.json")).schema_version).toBe(2);
  });

  it("converts linked targets again after a wrong answer is undone the way the notice says", async () => {
    const originals = JSON.parse(fixture("folder.json", "v0.1.0-alpha.12")) as {
      relativePath: string;
      text: string;
    }[];
    const folder = new DesktopFolder(structuredClone(originals));
    const open = async (answer: FieldFrameAnswer) => {
      const gate = new ScriptedGate(answer);
      const io = createProjectIoService(tauriCapabilities, {
        tauri: { invoke: folder.invoke },
        fieldFrameGate: gate,
      });
      let workspace = (await io.initialize())!;
      const migration = workspace.legacyMigration;
      if (migration) {
        ({ workspace } = await io.prepareLegacyProjectMigration(
          workspace,
          migration,
        ));
        await io.completeLegacyProjectMigration(workspace, migration);
      }
      return { gate, workspace };
    };
    await open({ frame: "field-center" });
    expect(JSON.parse(folder.text("project.json")).schema_version).toBe(2);

    folder.delete("project.json");
    folder.copyIn(originals);
    const { workspace } = await open(fromBlueCorner);

    expect(workspace.persistenceDamage).toBeFalsy();
    expect(anchors(workspace.project)?.[0].slice(0, 2)).toEqual([7, 2]);
    expect(workspace.project.linked_targets).toMatchObject([
      { x_meters: 4.14655, y_meters: -2.50821 },
      { x_meters: 0.77, y_meters: 0.785 },
    ]);
    const reopened = await open(fromBlueCorner);
    expect(reopened.gate.requests).toEqual([]);
    expect(reopened.workspace.project.linked_targets).toEqual(
      workspace.project.linked_targets,
    );
  });

  it("leaves the folder alone when the user picks Not now", async () => {
    const folder = new DesktopFolder(savedRecord().files);
    await expect(
      createProjectIoService(tauriCapabilities, {
        tauri: { invoke: folder.invoke },
        fieldFrameGate: new ScriptedGate(null),
      }).initialize(),
    ).resolves.toBeNull();
    expect(folder.changes).toEqual([]);
  });
});

describe("unsaved edits left behind by v1.0.0", () => {
  const journalKey = "bline.autosave-recovery.v1:old-tab";

  async function unsavedEdits(storage: MemoryStorage) {
    const opened = await service(
      savedByV1(),
      new ScriptedGate({ frame: "field-center" }),
    ).initialize();
    const project = structuredClone(opened!.project);
    const start = project.paths[0].path.path_elements[0];
    if (start.type === "waypoint") start.translation_target.x_meters = 6.7;
    storage.setItem(
      journalKey,
      JSON.stringify({
        format: 2,
        ownerId: "old-tab",
        project,
        expectedVersion: savedRecord().version,
      }),
    );
  }

  it("converts them with the answer already given for the project", async () => {
    const storage = savedByV1();
    await unsavedEdits(storage);
    const gate = new ScriptedGate(fromBlueCorner);
    const io = service(storage, gate);

    await restoreAutosaveRecoveryJournal(io, journal(storage));

    expect(gate.requests).toHaveLength(1);
    const reopened = await io.initialize();
    expect(anchors(reopened?.project)?.[0]).toEqual([
      1.57,
      1.535,
      0.7854 + 3.14159 - 2 * Math.PI,
    ]);
    expect(storage.getItem(journalKey)).toBeNull();
  });

  it("asks about them when the answer given for the project converted nothing", async () => {
    const storage = savedByV1();
    await unsavedEdits(storage);
    const second = slowTab(storage);
    await second.asked;
    await service(storage, new ScriptedGate(fromBlueCorner)).initialize();
    second.answer({ frame: "field-center" });
    await second.opened;

    await restoreAutosaveRecoveryJournal(second.io, journal(storage));

    expect(second.gate.requests).toMatchObject([
      { sourceName: "Sample Project (unsaved edits)" },
    ]);
    const recovered = (await second.io.listWorkspaces()).find(
      ({ displayName }) => displayName === "Sample Project (Recovered)",
    );
    expect(
      anchors((await second.io.openWorkspace(recovered!.id))?.project)?.[0],
    ).toEqual([1.57, 1.535, 0.7854 + 3.14159 - 2 * Math.PI]);
  });

  it("keeps them for later when the user picks Not now", async () => {
    const storage = savedByV1();
    await unsavedEdits(storage);
    const saved = storage.getItem(journalKey);

    await restoreAutosaveRecoveryJournal(
      service(storage, new ScriptedGate(null)),
      journal(storage),
    );

    expect(storage.getItem(journalKey)).toBe(saved);
    expect(storage.getItem(recordKey)).toBe(browserStorage[recordKey]);
  });

  it("keeps them, and still restores other projects, when converting fails", async () => {
    const storage = savedByV1();
    await unsavedEdits(storage);
    const saved = storage.getItem(journalKey);
    const recovery = journal(storage);
    await recovery.ready?.();
    recovery.write({
      project: createProject({ project_id: "other", display_name: "Other" }),
    });
    const write = storage.setItem.bind(storage);
    vi.spyOn(storage, "setItem").mockImplementation((key, value) => {
      if (key.startsWith("bline-web:original:")) {
        throw new DOMException("Full", "QuotaExceededError");
      }
      write(key, value);
    });
    const gate = new ScriptedGate(fromBlueCorner);
    const io = service(storage, gate);

    await expect(restoreAutosaveRecoveryJournal(io, recovery)).rejects.toThrow(
      "“Sample Project” wasn’t converted.",
    );

    expect(gate.requests).toHaveLength(1);
    expect(storage.getItem(journalKey)).toBe(saved);
    expect(storage.getItem(recordKey)).toBe(browserStorage[recordKey]);
    expect(
      (await io.listWorkspaces()).map(({ displayName }) => displayName),
    ).toContain("Other (Recovered)");
  });
});

describe("headings in a converted project", () => {
  const saved = 3.14159;
  const exactEnd = saved + saved - 2 * Math.PI;

  it("keeps the turn the path file had when the linked target was not rounded", async () => {
    const { store, files } = await openHalfTurn();

    expect(headingsIn(files())).toEqual([saved, exactEnd]);
    expect(store.getState().project?.linked_targets).toMatchObject([
      { rotation_radians: exactEnd },
    ]);
  });

  it("rounds only the heading the user changes", async () => {
    const { store, files } = await openHalfTurn();

    edit(store, {
      kind: "position",
      index: 1,
      position: { x_meters: 1, y_meters: 1 },
    });
    await store.getState().saveWorkspace();
    await store.getState().reloadFromDisk();
    expect(headingsIn(files())).toEqual([saved, exactEnd]);

    edit(store, { kind: "rotation", index: 0, rotationRadians: Math.PI / 3 });
    await store.getState().saveWorkspace();
    expect(headingsIn(files())).toEqual([1.0472, exactEnd]);

    store.getState().undo();
    await store.getState().saveWorkspace();
    expect(headingsIn(files())).toEqual([saved, exactEnd]);

    store.getState().redo();
    await store.getState().saveWorkspace();
    expect(headingsIn(files())).toEqual([1.0472, exactEnd]);
  });

  it("rounds a linked heading the same way in every place it is used", async () => {
    const { store, files } = await openHalfTurn();

    edit(store, { kind: "rotation", index: 1, rotationRadians: Math.PI / 3 });
    await store.getState().saveWorkspace();
    await store.getState().reloadFromDisk();

    expect(headingsIn(files())).toEqual([saved, 1.0472]);
    expect(store.getState().project?.linked_targets).toMatchObject([
      { rotation_radians: 1.0472 },
    ]);
  });

  it("copies an unedited heading exactly", async () => {
    const { store, files } = await openHalfTurn();
    const pathId = store.getState().activePathId!;

    store.getState().applyPathStructureEdit({ kind: "duplicate", index: 1 });
    store.getState().duplicatePath(pathId, "Copy");
    await store.getState().saveWorkspace();

    const expected = [saved, exactEnd, exactEnd];
    expect(headingsIn(files())).toEqual(expected);
    expect(headingsIn(files(), "paths/Copy.json")).toEqual(expected);
  });

  it("keeps a hand-converted path file when its linked target was not rounded", async () => {
    const { files } = await openHalfTurn(markOnly);

    expect(headingsIn(files())).toEqual([0, saved]);
  });

  it("reads headings an archive had not rounded yet as the old path file would have", async () => {
    const archive = JSON.parse(fixture("archive.json")) as {
      paths: { path: { path_elements: Record<string, unknown>[] } }[];
    };
    archive.paths[0].path.path_elements = halfTurn(Math.PI);

    const { project } = await service(
      new MemoryStorage(),
      new ScriptedGate(fromBlueCorner),
    ).importProjectArchive(null, file("Old.json", JSON.stringify(archive)));

    expect(
      project.paths[0].path.path_elements.map((element) =>
        element.type === "waypoint"
          ? element.rotation_target.rotation_radians
          : null,
      ),
    ).toEqual([saved, exactEnd]);
  });

  function halfTurn(end: number) {
    return [0, end].map((rotation_radians, index) => ({
      type: "waypoint",
      translation_target: { x_meters: 2 + index * 3, y_meters: 2 },
      rotation_target: { rotation_radians, profiled_rotation: true },
    }));
  }

  async function openHalfTurn(answer = fromBlueCorner) {
    const record = savedRecord();
    const storage = savedByV1();
    storage.setItem(
      recordKey,
      JSON.stringify({
        ...record,
        files: record.files.map(({ relativePath, text }) => {
          if (relativePath.startsWith("paths/")) {
            return {
              relativePath,
              text: JSON.stringify({ path_elements: halfTurn(saved) }),
            };
          }
          if (relativePath !== "project.json") return { relativePath, text };
          const metadata = JSON.parse(text) as {
            paths: Record<string, unknown>[];
          };
          return {
            relativePath,
            text: JSON.stringify({
              ...metadata,
              paths: metadata.paths.map((path) => ({
                ...path,
                editor_metadata: {
                  linked_targets: [{ element_index: 1, target_id: "score" }],
                },
              })),
              linked_targets: [
                {
                  target_id: "score",
                  display_name: "Score",
                  kind: "waypoint",
                  x_meters: 5,
                  y_meters: 2,
                  rotation_radians: Math.PI,
                },
              ],
            }),
          };
        }),
      }),
    );
    const store = createProjectStore();
    store
      .getState()
      .setProjectIoService(service(storage, new ScriptedGate(answer)));
    await store.getState().initializeWorkspace();
    const files = () =>
      (
        JSON.parse(storage.getItem(recordKey)!) as {
          files: { relativePath: string; text: string }[];
        }
      ).files;
    return { store, files };
  }

  function edit(store: ProjectStore, change: PathElementEdit) {
    expect(store.getState().applyPathElementEdit(change).status).toBe(
      "applied",
    );
  }

  function headingsIn(
    files: { relativePath: string; text: string }[],
    name = "paths/Sample Path.json",
  ) {
    const text = files.find(({ relativePath }) => relativePath === name)!.text;
    const { path_elements } = JSON.parse(text) as {
      path_elements: {
        field_center: { rotation_target: { rotation_radians: number } }[];
      };
    };
    return path_elements.field_center.map(
      ({ rotation_target }) => rotation_target.rotation_radians,
    );
  }
});

const originalAnchors = [
  [5.7, 2.5, 0.7854],
  [7, 4],
  [2.35619],
  [9.6, 4],
  [10.9, 5.5, 0.7854],
];
const convertedAnchors = [
  [2.57, 1.535, 0.7854 + 3.14159 - 2 * Math.PI],
  [1.27, 0.035],
  [2.35619 + 3.14159 - 2 * Math.PI],
  [-1.33, 0.035],
  [-2.63, -1.465, 0.7854 + 3.14159 - 2 * Math.PI],
];

const browserStorage = JSON.parse(fixture("browser-storage.json")) as Record<
  string,
  string
>;
const recordKey = `bline-web:workspace:${browserStorage["bline-web:current-workspace"]}`;

function savedRecord() {
  return JSON.parse(browserStorage[recordKey]) as {
    version: string;
    files: { relativePath: string; text: string }[];
  };
}

function savedByV1(): MemoryStorage {
  const storage = new MemoryStorage();
  for (const [key, value] of Object.entries(browserStorage)) {
    storage.setItem(key, value);
  }
  return storage;
}

function folderFiles(folder = "autos"): File[] {
  return savedRecord().files.map(({ relativePath, text }) =>
    file(`${folder}/${relativePath}`, text),
  );
}

function storedEntries(storage: MemoryStorage): [string, string | null][] {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index)!;
    return [key, storage.getItem(key)];
  });
}

function fixture(name: string, version = "v1.0.0"): string {
  return readFileSync(
    new URL(`../../fixtures/field-frame/${version}/${name}`, import.meta.url),
    "utf8",
  );
}

function slowTab(storage: MemoryStorage) {
  const gate = new ScriptedGate(fromBlueCorner);
  const ask = gate.ask.bind(gate);
  let answer!: (answer: FieldFrameAnswer) => void;
  let opened!: Promise<ProjectIoWorkspace | null>;
  const io = service(storage, gate);
  const asked = new Promise<void>((resolve) => {
    gate.ask = async () => {
      gate.ask = ask;
      resolve();
      return new Promise((settle) => (answer = settle));
    };
    opened = io.initialize();
  });
  return {
    io,
    gate,
    asked,
    opened,
    answer: (value: FieldFrameAnswer) => answer(value),
  };
}

function service(storage: MemoryStorage, fieldFrameGate: FieldFrameGate) {
  return createProjectIoService(browserWebCapabilities, {
    browser: { storage },
    fieldFrameGate,
  });
}

function file(path: string, text: string): File {
  return {
    name: path.split("/").at(-1) ?? path,
    webkitRelativePath: path.includes("/") ? path : "",
    text: async () => text,
  } as File;
}

function anchors(project: Project | undefined) {
  return project?.paths.at(-1)?.path.path_elements.flatMap((element) => {
    switch (element.type) {
      case "waypoint":
        return [
          [
            element.translation_target.x_meters,
            element.translation_target.y_meters,
            element.rotation_target.rotation_radians,
          ],
        ];
      case "translation":
        return [[element.x_meters, element.y_meters]];
      case "rotation":
        return [[element.rotation_radians]];
      default:
        return [];
    }
  });
}

function journal(storage: MemoryStorage) {
  const lockManager: BrowserRecoveryLockManager = {
    request: async (name, _options, callback) => callback({ name }),
  };
  return createBrowserAutosaveRecoveryJournal(storage, {
    ownerId: "new-tab",
    lockManager,
  });
}

class ScriptedGate implements FieldFrameGate {
  readonly requests: FieldFrameRequest[] = [];
  readonly conversions: FieldFrameConversion[] = [];

  constructor(private readonly answer: FieldFrameAnswer | null) {}

  async ask(request: FieldFrameRequest) {
    this.requests.push(request);
    return this.answer;
  }

  converted(conversion: FieldFrameConversion) {
    this.conversions.push(conversion);
  }
}

class DesktopFolder {
  readonly changes: string[] = [];
  private version = "v1";

  constructor(private files: { relativePath: string; text: string }[]) {}

  delete(relativePath: string) {
    this.files = this.files.filter(
      (entry) => entry.relativePath !== relativePath,
    );
    this.version = `${this.version}+`;
  }

  copyIn(files: { relativePath: string; text: string }[]) {
    for (const file of files) {
      this.delete(file.relativePath);
      this.files.push(file);
    }
  }

  text(relativePath: string): string {
    return (
      this.files.find((entry) => entry.relativePath === relativePath)?.text ??
      ""
    );
  }

  invoke = async <T>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<T> => {
    const summary = {
      id: "/team/autos",
      directoryLocator: "/team/autos",
      displayName: "autos",
      version: this.version,
      updatedAt: "2026-12-28T00:00:00.000Z",
    };
    const stored = (legacy: boolean) =>
      this.files
        .filter((entry) => isLegacyFile(entry) === legacy)
        .map(({ relativePath, text }) => ({ relativePath, contents: text }));
    if (command === "storage_read_project_files") {
      return {
        ...summary,
        files: stored(false),
        legacyFiles: stored(true),
      } as T;
    }
    if (command === "storage_delete_legacy_project_files") {
      this.files = this.files.filter((entry) => !isLegacyFile(entry));
      this.version = `${this.version}+`;
      return { ...summary, version: this.version } as T;
    }
    if (command === "storage_preserve_original_project_files") {
      this.changes.push(command);
      return "/team/autos/original-coordinates" as T;
    }
    if (
      command === "storage_write_project_files" ||
      command === "storage_prepare_legacy_project_files"
    ) {
      this.changes.push(command);
      const { files } = args as {
        files: { relativePath: string; contents: string }[];
      };
      this.files = [
        ...files.map(({ relativePath, contents }) => ({
          relativePath,
          text: contents,
        })),
        ...this.files.filter(isLegacyFile),
      ];
      this.version = `${this.version}+`;
      return { ...summary, version: this.version } as T;
    }
    if (/recent|list/.test(command)) return [summary] as T;
    return summary as T;
  };
}

function isLegacyFile({ relativePath }: { relativePath: string }): boolean {
  return relativePath.startsWith(".bline-web/");
}
