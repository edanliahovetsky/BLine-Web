import type {
  SerializedProjectDocument,
  SerializedProjectWorkspaceDocument,
} from "../core/io/projectSchema";
import type { Project } from "../core/model/project";
import { createWorkspaceId } from "../core/model/projectIdentity";
import { openProjectFromLegacyWorkspace } from "../core/io/legacyWorkspace";
import {
  deserializeBLineProjectArchive,
  isBLineProjectArchive,
} from "../core/io/blineProject";
import { deserializeProjectDocument } from "../core/io/projectSerde";
import {
  deserializeProjectWorkspaceDocument,
  projectDocumentToWorkspaceDocument,
} from "../core/io/workspaceSerde";
import type {
  ProjectFileDamage,
  ProjectTextFile,
} from "../core/io/projectFiles";
import type { FieldFrameAnswer } from "../core/io/fieldFrame";

export interface ProjectWorkspaceSummary {
  id: string;
  displayName: string;
  updatedAt: string;
  version: string;
  directoryPath?: string;
}

export interface ProjectReadSnapshot {
  project: Project;
  summary: ProjectWorkspaceSummary;
}

export interface WriteResult {
  version: string;
  updatedAt: string;
}

export interface ReversiblePreparation {
  rollback(): Promise<void>;
}

export async function rollbackReversiblePreparation(
  operationError: unknown,
  preparation: ReversiblePreparation | undefined,
): Promise<never> {
  if (!preparation) {
    throw operationError;
  }
  try {
    await preparation.rollback();
  } catch (rollbackError) {
    throw new AggregateError(
      [operationError, rollbackError],
      "Operation failed and its preparation could not be rolled back",
    );
  }
  throw operationError;
}

export interface FieldAssetPayload {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** Read-only shape for browser records written before canonical Project files. */
export interface LegacyStoredWorkspaceRecord {
  document: SerializedProjectWorkspaceDocument;
  version: string;
  updatedAt: string;
}

export interface StoredProjectRecord {
  document: SerializedProjectDocument;
  version: string;
  updatedAt: string;
}

export interface ProjectBundle {
  bundle_schema_version: 1;
  exported_at: string;
  projects: SerializedProjectDocument[];
}

export interface WorkspaceBundle {
  bundle_schema_version: 2;
  exported_at: string;
  workspaces: SerializedProjectWorkspaceDocument[];
}

export interface StorageAdapter {
  initialize?(): Promise<void>;
  listWorkspaces(): Promise<ProjectWorkspaceSummary[]>;
  readProject(id?: string): Promise<Project>;
  writeProject(
    project: Project,
    expectedVersion?: string,
    /** Opaque backing-record locator; it is not necessarily project.project_id. */
    storageId?: string,
  ): Promise<WriteResult>;
  /** Creates a distinct saved Project and rejects any existing target ID. */
  writeNewProject?(project: Project): Promise<WriteResult>;
  /**
   * Creates a distinct Project while holding the same cross-context ownership
   * boundary around the collision check, prerequisite preparation, and write.
   * If the write fails after preparation completes, rollback also finishes
   * before that ownership boundary is released.
   */
  writeNewProjectWithPreparation?(
    project: Project,
    prepare: () => Promise<ReversiblePreparation | undefined>,
  ): Promise<WriteResult>;
  /** Replaces the exact confirmed version under the same lock as asset preparation. */
  replaceProjectWithPreparation?(
    project: Project,
    expectedVersion: string,
    prepare: () => Promise<ReversiblePreparation | undefined>,
  ): Promise<WriteResult>;
  /** Reads the latest backing version without changing current workspace ownership. */
  getWorkspaceVersion?(id: string): Promise<string | undefined>;
  deleteWorkspace?(id: string, expectedVersion?: string): Promise<void>;
  readFieldAsset?(
    workspaceId: string,
    assetId: string,
  ): Promise<FieldAssetPayload | null>;
  deleteFieldAsset?(workspaceId: string, assetId: string): Promise<void>;
}

export interface CurrentWorkspaceAdapter extends StorageAdapter {
  getCurrentWorkspaceId(): Promise<string | null>;
  setCurrentWorkspaceId(id: string | null): Promise<void>;
}

export interface ProjectFolderAdapter extends StorageAdapter {
  /** Explicit recovery only: recreate a missing folder without replacing an existing one. */
  recreateProjectFolder?(
    project: Project,
    storageId: string,
  ): Promise<WriteResult>;
  readProjectSnapshot(
    id: string,
    options?: { establishRecoveryOwnership?: boolean },
  ): Promise<ProjectReadSnapshot>;
  getCurrentWorkspace(): Promise<ProjectWorkspaceSummary | null>;
  listRecentWorkspaces(): Promise<ProjectWorkspaceSummary[]>;
  openWorkspace(): Promise<ProjectWorkspaceSummary | null>;
  createWorkspace(): Promise<ProjectWorkspaceSummary | null>;
  switchWorkspace(
    id: string,
    expectedVersion?: string,
  ): Promise<ProjectWorkspaceSummary | null>;
}

export interface DamageAwareStorageAdapter extends StorageAdapter {
  getCurrentProjectDamage(storageId?: string): ProjectFileDamage | null;
  replaceDamagedProject(
    project: Project,
    expectedVersion?: string,
    storageId?: string,
  ): Promise<WriteResult>;
}

export interface FieldFrameConversionResult {
  converted: boolean;
  directoryPath: string | null;
}

export type OriginalProjectContent =
  | { files: ProjectTextFile[] }
  | { archiveText: string };

export interface FieldFrameStorageAdapter extends StorageAdapter {
  convertToFieldCenter(
    storageId: string,
    answer: FieldFrameAnswer,
  ): Promise<FieldFrameConversionResult>;
  readOriginalProject?(
    storageId: string,
  ): Promise<OriginalProjectContent | null>;
}

export type LegacyProjectMigrationPreparation =
  | ({ status: "prepared" | "already-prepared" } & WriteResult)
  | { status: "rejected" };

export interface LegacyProjectMetadataAdapter extends StorageAdapter {
  getLegacyProjectMigrationSourceId(storageId?: string): string | null;
  prepareLegacyProjectMigration(
    project: Project,
    expectedVersion: string,
    sourceStorageId: string,
  ): Promise<LegacyProjectMigrationPreparation>;
  deleteLegacyProjectFiles(
    expectedVersion: string,
    sourceStorageId: string,
    stableProjectId: string,
  ): Promise<WriteResult | null>;
}

export class StorageConflictError extends Error {
  readonly expectedVersion: string | undefined;
  readonly actualVersion: string | undefined;

  constructor(
    message: string,
    expectedVersion?: string,
    actualVersion?: string,
  ) {
    super(message);
    this.name = "StorageConflictError";
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export class ProjectNotFoundError extends Error {
  constructor(id: string) {
    super(`Project not found: ${id}`);
    this.name = "ProjectNotFoundError";
  }
}

export function missingProjectDirectoryPath(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  const prefix = "Desktop project directory does not exist: ";
  return message.startsWith(prefix)
    ? message.slice(prefix.length).trim() || null
    : null;
}

/** A create/import collision is not a stale save and must not offer overwrite recovery. */
export class ProjectAlreadyExistsError extends StorageConflictError {
  constructor(
    readonly projectId: string,
    actualVersion?: string,
  ) {
    super(
      "This project is already saved in this browser. Open it from the project list instead. Your existing project was not replaced.",
      undefined,
      actualVersion,
    );
    this.name = "ProjectAlreadyExistsError";
  }
}

export class ProjectPersistenceDamageError extends Error {
  constructor(readonly damage: ProjectFileDamage) {
    super(
      `Project metadata is damaged and must be explicitly replaced or repaired: ${damage.message}`,
    );
    this.name = "ProjectPersistenceDamageError";
  }
}

export async function decodeWorkspaceArchive(archive: Blob): Promise<Project> {
  const parsed = JSON.parse(await archive.text()) as unknown;

  if (isBLineProjectArchive(parsed)) {
    return deserializeBLineProjectArchive(parsed);
  }

  if (isWorkspaceBundle(parsed)) {
    const [workspace] = parsed.workspaces;
    if (!workspace) {
      throw new Error("Workspace bundle is empty");
    }
    return projectFromLegacyWorkspace(workspace);
  }

  if (isProjectBundle(parsed)) {
    return legacyProjectBundleToWorkspace(parsed);
  }

  return projectFromLegacyWorkspace(parsed);
}

export function compareWorkspaceSummaries(
  a: ProjectWorkspaceSummary,
  b: ProjectWorkspaceSummary,
): number {
  return (
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.displayName.localeCompare(b.displayName) ||
    a.id.localeCompare(b.id)
  );
}

export function isCurrentWorkspaceAdapter(
  adapter: StorageAdapter,
): adapter is CurrentWorkspaceAdapter {
  const candidate = adapter as Partial<CurrentWorkspaceAdapter>;
  return (
    typeof candidate.getCurrentWorkspaceId === "function" &&
    typeof candidate.setCurrentWorkspaceId === "function"
  );
}

export function isProjectFolderAdapter(
  adapter: StorageAdapter,
): adapter is ProjectFolderAdapter {
  const candidate = adapter as Partial<ProjectFolderAdapter>;
  return (
    typeof candidate.getCurrentWorkspace === "function" &&
    typeof candidate.readProjectSnapshot === "function" &&
    typeof candidate.listRecentWorkspaces === "function" &&
    typeof candidate.openWorkspace === "function" &&
    typeof candidate.createWorkspace === "function" &&
    typeof candidate.switchWorkspace === "function"
  );
}

export function isDamageAwareStorageAdapter(
  adapter: StorageAdapter,
): adapter is DamageAwareStorageAdapter {
  const candidate = adapter as Partial<DamageAwareStorageAdapter>;
  return (
    typeof candidate.getCurrentProjectDamage === "function" &&
    typeof candidate.replaceDamagedProject === "function"
  );
}

export function isFieldFrameStorageAdapter(
  adapter: StorageAdapter,
): adapter is FieldFrameStorageAdapter {
  return (
    typeof (adapter as Partial<FieldFrameStorageAdapter>)
      .convertToFieldCenter === "function"
  );
}

export function isLegacyProjectMetadataAdapter(
  adapter: StorageAdapter,
): adapter is LegacyProjectMetadataAdapter {
  return (
    typeof (adapter as Partial<LegacyProjectMetadataAdapter>)
      .getLegacyProjectMigrationSourceId === "function" &&
    typeof (adapter as Partial<LegacyProjectMetadataAdapter>)
      .prepareLegacyProjectMigration === "function" &&
    typeof (adapter as Partial<LegacyProjectMetadataAdapter>)
      .deleteLegacyProjectFiles === "function"
  );
}

function legacyProjectBundleToWorkspace(bundle: ProjectBundle): Project {
  const projects = bundle.projects.map((project) =>
    deserializeProjectDocument(project, {
      fallbackProjectId: createWorkspaceId(),
    }),
  );
  const first = projects[0];

  if (!first) {
    throw new Error("Project bundle is empty");
  }

  return projectFromLegacyWorkspace({
    ...projectDocumentToWorkspaceDocument(first, {
      fallbackProjectId: first.project_id,
      fallbackDisplayName: first.display_name,
    }),
    paths: projects.map((project) => ({
      path_id: project.project_id,
      display_name: project.display_name,
      file_name: project.path_file_name ?? `${project.project_id}.json`,
      path: project.path,
    })),
    active_path_id: first.project_id,
  });
}

function projectFromLegacyWorkspace(input: unknown): Project {
  return openProjectFromLegacyWorkspace(
    deserializeProjectWorkspaceDocument(input, {
      fallbackProjectId: createWorkspaceId(),
    }),
  ).project;
}

function isWorkspaceBundle(input: unknown): input is WorkspaceBundle {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return false;
  }

  return (
    "bundle_schema_version" in input &&
    (input as { bundle_schema_version: unknown }).bundle_schema_version === 2 &&
    "workspaces" in input &&
    Array.isArray((input as { workspaces: unknown }).workspaces)
  );
}

function isProjectBundle(input: unknown): input is ProjectBundle {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return false;
  }

  return (
    "bundle_schema_version" in input &&
    "projects" in input &&
    Array.isArray((input as { projects: unknown }).projects)
  );
}
