import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserWebCapabilities,
  tauriCapabilities,
} from "../../../src/env/capabilities";
import type { LabsFeatureId } from "../../../src/labs/features";
import {
  hydrateLabs,
  isLabsFeatureOn,
  labsStore,
  setLabsFeature,
} from "../../../src/state/labsStore";
import { tourStore } from "../../../src/ui/tours/tourStore";
import { flushUserData, initializeUserData } from "../../../src/userData";
import {
  BROWSER_USER_DATA_KEY,
  type UserDataInvoke,
} from "../../../src/userData/adapters";
import { defaultUserData } from "../../../src/userData/model";

const alpha = "alpha" as LabsFeatureId;
const beta = "beta" as LabsFeatureId;

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

type Storage = ReturnType<typeof memoryStorage>;

async function openApp(browserStorage: Storage) {
  const userData = await initializeUserData(browserWebCapabilities, {
    browserStorage,
  });
  hydrateLabs(userData.enabled_lab_ids ?? []);
}

function savedIds(storage: Storage): unknown {
  return JSON.parse(storage.getItem(BROWSER_USER_DATA_KEY)!).enabled_lab_ids;
}

describe("Labs choices", () => {
  beforeEach(() => hydrateLabs([]));

  it("starts off and changes one feature at a time, right away", async () => {
    const storage = memoryStorage();
    await openApp(storage);
    expect(isLabsFeatureOn(alpha)).toBe(false);

    const changed = vi.fn();
    const unsubscribe = labsStore.subscribe(changed);
    setLabsFeature(alpha, true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(isLabsFeatureOn(alpha)).toBe(true);
    expect(isLabsFeatureOn(beta)).toBe(false);

    setLabsFeature(beta, true);
    setLabsFeature(alpha, false);
    expect(isLabsFeatureOn(alpha)).toBe(false);
    expect(isLabsFeatureOn(beta)).toBe(true);
    unsubscribe();
  });

  it("survives reopening the app and saves a repeated choice once", async () => {
    const storage = memoryStorage();
    await openApp(storage);
    setLabsFeature(alpha, true);
    setLabsFeature(alpha, true);
    await flushUserData();
    expect(savedIds(storage)).toEqual(["alpha"]);

    hydrateLabs([]);
    await openApp(storage);
    expect(isLabsFeatureOn(alpha)).toBe(true);

    setLabsFeature(alpha, false);
    await flushUserData();
    expect(storage.getItem(BROWSER_USER_DATA_KEY)).not.toContain(
      "enabled_lab_ids",
    );
    await openApp(storage);
    expect(isLabsFeatureOn(alpha)).toBe(false);
  });

  it("survives reopening the desktop app", async () => {
    let document: { revision: number; data: unknown } | null = null;
    const tauriInvoke = (async (command, args) => {
      if (command === "storage_read_user_data") return document;
      if (command === "storage_compare_and_swap_user_data") {
        const revision = (args!.expectedRevision as number) + 1;
        document = { revision, data: structuredClone(args!.data) };
        return { status: "written", revision };
      }
      throw new Error(`Unexpected command ${command}`);
    }) as UserDataInvoke;
    const options = { tauriInvoke, browserStorage: memoryStorage() };

    await initializeUserData(tauriCapabilities, options);
    setLabsFeature(alpha, true);
    await flushUserData();

    const reopened = await initializeUserData(tauriCapabilities, options);
    expect(reopened.enabled_lab_ids).toEqual(["alpha"]);
  });

  it("opens data saved before Labs without having to write", async () => {
    const values = new Map([
      [BROWSER_USER_DATA_KEY, JSON.stringify(defaultUserData)],
    ]);
    expect(values.get(BROWSER_USER_DATA_KEY)).not.toContain("enabled_lab_ids");
    const fullStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: () => {
        throw new DOMException("Storage is full", "QuotaExceededError");
      },
    };
    await openApp(fullStorage);
    expect(isLabsFeatureOn(alpha)).toBe(false);
  });

  it("opens desktop data saved before Labs when its file cannot be written", async () => {
    const tauriInvoke = (async (command) => {
      if (command === "storage_read_user_data") {
        return { revision: 1, data: structuredClone(defaultUserData) };
      }
      throw new Error("The disk is full");
    }) as UserDataInvoke;
    const opened = await initializeUserData(tauriCapabilities, {
      tauriInvoke,
      browserStorage: memoryStorage(),
    });
    expect(opened).toEqual(defaultUserData);
  });

  it("is off during a lesson and returns to the saved choice after it", async () => {
    const storage = memoryStorage();
    await openApp(storage);
    setLabsFeature(alpha, true);
    tourStore.getState().start("editor-basics");
    expect(isLabsFeatureOn(alpha)).toBe(false);
    tourStore.getState().exit();
    expect(isLabsFeatureOn(alpha)).toBe(true);
    await flushUserData();
    expect(savedIds(storage)).toEqual(["alpha"]);
  });

  it.each([
    ["missing", undefined, []],
    ["null", null, []],
    ["text", "alpha", []],
    ["an object", { alpha: true }, []],
    ["mixed with junk", [7, "", null, "beta", "beta"], ["beta"]],
  ])("treats saved choices that are %s as off", async (_, saved, expected) => {
    const storage = memoryStorage();
    storage.setItem(
      BROWSER_USER_DATA_KEY,
      JSON.stringify({
        ...defaultUserData,
        completed_tour_ids: ["editor-basics"],
        enabled_lab_ids: saved,
      }),
    );
    await openApp(storage);
    expect(isLabsFeatureOn(alpha)).toBe(false);
    expect(labsStore.getState().enabledIds).toEqual(expected);
    setLabsFeature(alpha, true);
    await flushUserData();
    expect(savedIds(storage)).toEqual([...expected, "alpha"]);
    expect(
      JSON.parse(storage.getItem(BROWSER_USER_DATA_KEY)!).completed_tour_ids,
    ).toEqual(["editor-basics"]);
  });

  it("keeps choices made in two open tabs", async () => {
    const storage = memoryStorage();
    await openApp(storage);
    setLabsFeature(alpha, true);
    await flushUserData();

    const { UserDataService } = await import("../../../src/userData/service");
    const { BrowserUserDataAdapter } =
      await import("../../../src/userData/adapters");
    const otherTab = new UserDataService(
      new BrowserUserDataAdapter({ storage }),
    );
    await otherTab.initialize();
    otherTab.update((current) => ({ ...current, enabled_lab_ids: [] }));
    await otherTab.flush();

    setLabsFeature(beta, true);
    await flushUserData();
    expect(savedIds(storage)).toEqual(["beta"]);
  });
});
