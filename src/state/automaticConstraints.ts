import {
  applyGeneratedAutoRadii,
  canGenerateAutoConstraints,
  clearGeneratedAutoConstraints,
  hasGeneratedAutoConstraints,
} from "../core/constraints/autoConstraintGeneration";
import {
  autoVelocityInputsChanged,
  autoVelocityRefreshRequest,
  refreshAutoVelocityConstraints,
  type AutoVelocitySettings,
} from "../core/constraints/autoVelocityApply";
import type { ProjectConfig } from "../core/model/project";
import type { PathModel } from "../core/model/path";
import {
  requestAutoRadiiAndCaps,
  supersededAutoVelocityProfile,
  type AutoRadiiAndCapsRun,
} from "../platform/autoVelocityRunner";
import { autoVelocityStore, type AutoVelocityStore } from "./autoVelocityStore";
import {
  captureProjectEditOwnership,
  captureProjectMutationOwnership,
  projectMutationIsCurrent,
  projectStore,
  type DerivedPathCommandResult,
  type ProjectEditOwnership,
  type ProjectMutationOwnership,
  type ProjectStore,
} from "./projectStore";

export const automaticConstraintSyncDelayMs = 400;

interface AutomaticConstraintOptions {
  projects?: ProjectStore;
  request?: typeof requestAutoRadiiAndCaps;
  status?: AutoVelocityStore;
}

export interface AutomaticConstraintSyncOptions extends AutomaticConstraintOptions {
  delayMs?: number;
}

export function canGenerateAutomaticConstraints(
  path: PathModel | null,
): boolean {
  return path !== null && canGenerateAutoConstraints(path);
}

export function canClearAutomaticConstraints(path: PathModel | null): boolean {
  return path !== null && hasGeneratedAutoConstraints(path);
}

interface SyncCandidate {
  token: number;
  ownership: ProjectEditOwnership;
  pathId: string;
  path: PathModel;
  config: ProjectConfig;
  refresh: NonNullable<ReturnType<typeof autoVelocityRefreshRequest>>;
  initialGeneration: boolean;
}

/** Runs explicit generation and records one undoable Path edit if it still owns its inputs. */
export async function generateAutomaticConstraints(
  settings: AutoVelocitySettings,
  options: AutomaticConstraintOptions = {},
): Promise<void> {
  const projects = options.projects ?? projectStore;
  const request = options.request ?? requestAutoRadiiAndCaps;
  const status = options.status ?? autoVelocityStore;
  const initialState = projects.getState();
  const ownership = captureProjectMutationOwnership(initialState);
  const initialProject = initialState.project;
  const initialPath = initialProject?.paths.find(
    (path) => path.path_id === initialState.activePathId,
  );
  if (
    !ownership ||
    !initialProject ||
    !initialPath ||
    status.getState().runSource === "manual"
  ) {
    return;
  }

  const pathSnapshot = structuredClone(initialPath.path);
  const configSnapshot = structuredClone(initialProject.config);
  const settingsSnapshot = structuredClone(settings);
  status.getState().setLastError(null);
  status.getState().setPhase("running", "manual");

  try {
    const run = await request(pathSnapshot, configSnapshot, settingsSnapshot);
    if (run === supersededAutoVelocityProfile) {
      return;
    }

    const currentState = projects.getState();
    const currentProject = currentState.project;
    const currentPath = currentProject?.paths.find(
      (path) => path.path_id === initialPath.path_id,
    );
    if (
      !currentProject ||
      !currentPath ||
      !projectMutationIsCurrent(currentState, ownership)
    ) {
      return;
    }

    applyManualResult(
      projects,
      initialPath.path_id,
      currentProject.config,
      settingsSnapshot,
      run,
    );
  } catch (error) {
    if (projectMutationIsCurrent(projects.getState(), ownership)) {
      status
        .getState()
        .setLastError(error instanceof Error ? error.message : String(error));
    }
  } finally {
    if (status.getState().runSource === "manual") {
      status.getState().setPhase("idle");
    }
  }
}

/** Clears generated caps and radii only, as one ordinary undoable action. */
export function clearAutomaticConstraints(
  options: Pick<AutomaticConstraintOptions, "projects"> = {},
): boolean {
  const projects = options.projects ?? projectStore;
  const state = projects.getState();
  const path = state.project?.paths.find(
    (candidate) => candidate.path_id === state.activePathId,
  );
  if (!path || !hasGeneratedAutoConstraints(path.path)) {
    return false;
  }

  let previous: PathModel | null = null;
  projects.getState().applyPathCommand({
    description: "Clear generated constraints",
    apply: (current) => {
      previous = current;
      return clearGeneratedAutoConstraints(current);
    },
    revert: (current) => previous ?? current,
  });
  return true;
}

/**
 * Keeps existing generated output current after user edits. Accepted output is
 * folded into the exact edit that triggered it; navigation alone is harmless.
 */
export function startAutomaticConstraintSync(
  options: AutomaticConstraintSyncOptions = {},
): () => void {
  const projects = options.projects ?? projectStore;
  const request = options.request ?? requestAutoRadiiAndCaps;
  const status = options.status ?? autoVelocityStore;
  const delayMs = options.delayMs ?? automaticConstraintSyncDelayMs;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let nextToken = 1;
  let currentToken = 0;
  let waiting: (() => void) | null = null;
  let disposed = false;
  const outdatedPathIds = new Set<string>();
  const lastAppliedUnstampedTokens = new Map<string, string>();
  const pendingInitialGenerationPathIds = new Set<string>();
  let considered = captureProjectMutationOwnership(projects.getState());

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const settle = () => {
    if (!disposed && status.getState().runSource === "sync") {
      status.getState().setPhase("idle");
    }
  };
  const invalidate = () => {
    currentToken = nextToken++;
    waiting = null;
    cancelTimer();
  };

  const run = (candidate: SyncCandidate) => {
    if (
      disposed ||
      candidate.token !== currentToken ||
      !syncCandidateIsCurrent(projects, candidate) ||
      !status.getState().autoSyncEnabled
    ) {
      settle();
      return;
    }

    status.getState().setLastError(null);
    status.getState().setPhase("running", "sync");
    request(candidate.path, candidate.config, candidate.refresh.settings)
      .then((result) => {
        const apply = () => finish(candidate, result);
        if (status.getState().held) {
          waiting = apply;
        } else {
          apply();
        }
      })
      .catch((error: unknown) => {
        if (
          !disposed &&
          candidate.token === currentToken &&
          syncCandidateIsCurrent(projects, candidate)
        ) {
          outdatedPathIds.delete(candidate.pathId);
          status
            .getState()
            .setLastError(
              error instanceof Error ? error.message : String(error),
            );
        }
      })
      .finally(() => {
        if (candidate.token === currentToken) {
          settle();
        }
      });
  };

  const finish = (
    candidate: SyncCandidate,
    result: Awaited<ReturnType<typeof request>>,
  ) => {
    if (
      disposed ||
      result === supersededAutoVelocityProfile ||
      candidate.token !== currentToken ||
      !status.getState().autoSyncEnabled ||
      !syncCandidateIsCurrent(projects, candidate)
    ) {
      return;
    }
    const nextRevision = candidate.ownership.revision + 1;
    considered = {
      projectId: candidate.ownership.projectId,
      projectSessionId: candidate.ownership.projectSessionId,
      revision: nextRevision,
    };
    const outcome = applySyncResult(projects, candidate, result);
    if (outcome !== "applied") {
      considered = captureProjectMutationOwnership(projects.getState());
    }
    if (outcome !== "stale" && !candidate.refresh.hasGeneratedVelocityCaps) {
      lastAppliedUnstampedTokens.set(
        candidate.pathId,
        unstampedRefreshToken(candidate),
      );
    }
    if (outcome !== "stale" && candidate.initialGeneration) {
      pendingInitialGenerationPathIds.delete(candidate.pathId);
    }
    settle();
    if (outcome !== "stale") {
      outdatedPathIds.delete(candidate.pathId);
      evaluate(true);
    }
  };

  const evaluate = (force = false) => {
    if (disposed) return;
    const state = projects.getState();
    const ownership = captureProjectEditOwnership(state);
    for (const pathId of ownership?.initialAutomaticConstraintPathIds ?? []) {
      pendingInitialGenerationPathIds.add(pathId);
    }
    const currentPathIds = new Set(
      state.project?.paths.map((path) => path.path_id) ?? [],
    );
    for (const pathId of pendingInitialGenerationPathIds) {
      if (!currentPathIds.has(pathId)) {
        pendingInitialGenerationPathIds.delete(pathId);
      }
    }
    const statusState = status.getState();
    if (!statusState.autoSyncEnabled || statusState.runSource === "manual") {
      invalidate();
      outdatedPathIds.clear();
      settle();
      return;
    }

    const mutation = captureProjectMutationOwnership(state);
    if (!force && sameMutation(mutation, considered)) {
      return;
    }
    considered = mutation;
    invalidate();

    if (!ownership || !state.project) {
      settle();
      return;
    }

    let selected: {
      path: (typeof state.project.paths)[number];
      refresh: NonNullable<ReturnType<typeof autoVelocityRefreshRequest>>;
      initialGeneration: boolean;
    } | null = null;
    for (const candidate of state.project.paths) {
      const previousPath = ownership.previousProject.paths.find(
        (previous) => previous.path_id === candidate.path_id,
      );
      const pendingInitialGeneration =
        pendingInitialGenerationPathIds.has(candidate.path_id) &&
        canGenerateAutoConstraints(candidate.path);
      const candidateRefresh = autoVelocityRefreshRequest(
        candidate.path,
        state.project.config,
        { includeUnseeded: pendingInitialGeneration },
      );
      const initialGeneration =
        pendingInitialGeneration &&
        candidateRefresh !== null &&
        !candidateRefresh.hasGeneratedVelocityCaps;
      if (
        pendingInitialGenerationPathIds.has(candidate.path_id) &&
        candidateRefresh?.hasGeneratedVelocityCaps
      ) {
        pendingInitialGenerationPathIds.delete(candidate.path_id);
      }
      if (!candidateRefresh?.stale || candidateRefresh.signature === null) {
        continue;
      }
      if (
        previousPath &&
        autoVelocityInputsChanged(
          previousPath.path,
          ownership.previousProject.config,
          candidate.path,
          state.project.config,
        )
      ) {
        outdatedPathIds.add(candidate.path_id);
      }
      if (
        (initialGeneration || outdatedPathIds.has(candidate.path_id)) &&
        (candidateRefresh.hasGeneratedVelocityCaps ||
          initialGeneration ||
          lastAppliedUnstampedTokens.get(candidate.path_id) !==
            unstampedRefreshToken({
              ownership,
              pathId: candidate.path_id,
              refresh: candidateRefresh,
            }))
      ) {
        selected = {
          path: candidate,
          refresh: candidateRefresh,
          initialGeneration,
        };
        break;
      }
    }
    if (!selected) {
      settle();
      return;
    }
    const { path, refresh, initialGeneration } = selected;

    const candidate: SyncCandidate = {
      token: nextToken++,
      ownership,
      pathId: path.path_id,
      path: structuredClone(path.path),
      config: structuredClone(state.project.config),
      refresh,
      initialGeneration,
    };
    currentToken = candidate.token;
    status.getState().setPhase("pending", "sync");
    timer = setTimeout(() => {
      timer = null;
      run(candidate);
    }, delayMs);
  };

  let session = projects.getState().projectSessionId;
  const unsubscribeProject = projects.subscribe((state) => {
    if (state.projectSessionId !== session) {
      session = state.projectSessionId;
      lastAppliedUnstampedTokens.clear();
      outdatedPathIds.clear();
      pendingInitialGenerationPathIds.clear();
      status.getState().reset();
      invalidate();
      considered = captureProjectMutationOwnership(state);
      return;
    }
    evaluate();
  });
  let syncEnabled = status.getState().autoSyncEnabled;
  let runSource = status.getState().runSource;
  const unsubscribeStatus = status.subscribe((state) => {
    const toggleChanged = state.autoSyncEnabled !== syncEnabled;
    const manualChanged =
      state.runSource === "manual" || runSource === "manual";
    syncEnabled = state.autoSyncEnabled;
    runSource = state.runSource;
    if (toggleChanged || manualChanged) {
      evaluate(true);
    } else if (waiting && !state.held) {
      const apply = waiting;
      waiting = null;
      apply();
    }
  });

  return () => {
    disposed = true;
    invalidate();
    unsubscribeProject();
    unsubscribeStatus();
  };
}

function applyManualResult(
  projects: ProjectStore,
  pathId: string,
  config: ProjectConfig,
  settings: AutoVelocitySettings,
  run: AutoRadiiAndCapsRun,
): void {
  let previous: PathModel | null = null;
  projects.getState().applyPathCommand(
    {
      description: "Generate constraints",
      apply: (path) => {
        previous = path;
        return refreshAutoVelocityConstraints(
          applyGeneratedAutoRadii(path, run.radii),
          config,
          { whenPresentOnly: false, settings },
        );
      },
      revert: (path) => previous ?? path,
    },
    pathId,
  );
}

function applySyncResult(
  projects: ProjectStore,
  candidate: SyncCandidate,
  run: AutoRadiiAndCapsRun,
): DerivedPathCommandResult {
  return projects.getState().applyDerivedPathCommand(
    {
      description: "Sync generated constraints",
      apply: (path) =>
        refreshAutoVelocityConstraints(
          applyGeneratedAutoRadii(path, run.radii),
          candidate.config,
          {
            whenPresentOnly: !candidate.initialGeneration,
            settings: candidate.refresh.settings,
          },
        ),
      revert: (path) => path,
    },
    candidate.ownership,
    candidate.pathId,
  );
}

function syncCandidateIsCurrent(
  projects: ProjectStore,
  candidate: SyncCandidate,
): boolean {
  const state = projects.getState();
  const path = state.project?.paths.find(
    (current) => current.path_id === candidate.pathId,
  );
  return (
    projectMutationIsCurrent(state, candidate.ownership) &&
    state.history.getState().undoStack.at(-1) ===
      candidate.ownership.historyEntry &&
    Boolean(
      path &&
      state.project &&
      autoVelocityRefreshRequest(path.path, state.project.config, {
        includeUnseeded: candidate.initialGeneration,
      })?.signature === candidate.refresh.signature,
    )
  );
}

function sameMutation(
  left: ProjectMutationOwnership | null,
  right: ProjectMutationOwnership | null,
): boolean {
  return (
    left?.projectId === right?.projectId &&
    left?.projectSessionId === right?.projectSessionId &&
    left?.revision === right?.revision
  );
}

function unstampedRefreshToken(
  candidate: Pick<SyncCandidate, "ownership" | "pathId" | "refresh">,
): string {
  return `${candidate.ownership.projectSessionId}:${candidate.ownership.projectId}:${candidate.pathId}:${candidate.refresh.signature ?? "unsignable"}`;
}
