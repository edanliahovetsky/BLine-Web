import type { EnvironmentCapabilities } from "../../env/capabilities";
import {
  BrowserStorage,
  TauriStorage,
  type BrowserStorageOptions,
  type StorageAdapter,
  type TauriStorageOptions,
} from "../../storage";
import {
  StorageProjectIoService,
  createBrowserProjectIoCapabilities,
  createDesktopProjectIoCapabilities,
} from "./service";
import type { FieldFrameGate, ProjectIoService } from "./types";

export interface CreateProjectIoServiceOptions {
  storage?: StorageAdapter;
  browser?: BrowserStorageOptions;
  tauri?: TauriStorageOptions;
  fieldFrameGate?: FieldFrameGate;
}

export function createProjectIoService(
  environment: EnvironmentCapabilities,
  options: CreateProjectIoServiceOptions = {},
): ProjectIoService {
  const desktop = environment.shell === "tauri";
  if (options.storage) {
    return new StorageProjectIoService(
      options.storage,
      desktop
        ? createDesktopProjectIoCapabilities()
        : createBrowserProjectIoCapabilities(),
      options.fieldFrameGate,
    );
  }

  if (desktop) {
    return new StorageProjectIoService(
      new TauriStorage(options.tauri),
      createDesktopProjectIoCapabilities(),
      options.fieldFrameGate,
    );
  }

  return new StorageProjectIoService(
    new BrowserStorage(options.browser),
    createBrowserProjectIoCapabilities(),
    options.fieldFrameGate,
  );
}

export * from "./types";
export * from "./errors";
