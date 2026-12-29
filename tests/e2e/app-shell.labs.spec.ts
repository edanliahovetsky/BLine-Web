import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { LabsFeature } from "../../src/labs/features";
import { fakeFeature, labsFeaturesModule } from "../labs/fakeFeature";
import {
  gotoSampleEditor,
  openProjectSettings,
} from "./support/app-shell-shared";

async function registerLabs(page: Page, features: readonly LabsFeature[]) {
  await page.route(/\/src\/labs\/features\.ts/, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: labsFeaturesModule(features),
    }),
  );
}

const dialogOf = (page: Page) =>
  page.getByRole("dialog", { name: "Edit Config" });
const labsButton = (page: Page) =>
  dialogOf(page).getByRole("button", { name: "Labs", exact: true });
const labsSwitch = (page: Page) =>
  dialogOf(page).getByRole("switch", { name: fakeFeature.name });

async function openLabs(page: Page) {
  await openProjectSettings(page);
  await labsButton(page).click();
  await expect(
    dialogOf(page).getByRole("heading", { name: "Labs", exact: true }),
  ).toBeVisible();
}

async function editorState(page: Page) {
  return page.evaluate(async () => {
    const { projectStore }: typeof import("../../src/state/projectStore") =
      await import(/* @vite-ignore */ "/src/state/projectStore.ts" as string);
    const { flushUserData, readUserData }: typeof import("../../src/userData") =
      await import(/* @vite-ignore */ "/src/userData/index.ts" as string);
    await flushUserData();
    const state = projectStore.getState();
    const history = state.history.getState();
    return {
      project: JSON.stringify(state.project),
      archive: await (await state.exportProjectArchive())!.text(),
      undo: history.undoStack.length,
      redo: history.redoStack.length,
      labs: readUserData().enabled_lab_ids ?? [],
    };
  });
}

async function savedProjects(page: Page) {
  await expect(page.getByTestId("save-status")).toContainText("Saved");
  return page.evaluate(() =>
    JSON.stringify(
      Object.entries(localStorage)
        .filter(([key]) => key.startsWith("bline-web:workspace:"))
        .sort(),
    ),
  );
}

async function exportAutos(page: Page): Promise<Buffer> {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import / Export" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export Autos Folder..." }).click();
  return readFile((await (await downloading).path())!);
}

test("a Labs feature turns on, survives a reload and turns off", async ({
  page,
}) => {
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);
  await openLabs(page);
  await expect(labsSwitch(page)).not.toBeChecked();
  await labsSwitch(page).click();
  await expect(labsSwitch(page)).toBeChecked();
  expect((await editorState(page)).labs).toEqual([fakeFeature.id]);
  await dialogOf(page).getByRole("button", { name: "Done" }).click();
  await expect(dialogOf(page)).toHaveCount(0);

  await page.reload();
  await gotoSampleEditor(page);
  await openLabs(page);
  await expect(labsSwitch(page)).toBeChecked();
  await dialogOf(page).getByText(fakeFeature.name, { exact: true }).click();
  await expect(labsSwitch(page)).not.toBeChecked();
  expect((await editorState(page)).labs).toEqual([]);

  await page.reload();
  await gotoSampleEditor(page);
  await openLabs(page);
  await expect(labsSwitch(page)).not.toBeChecked();
});

test("Labs stays out of Settings when nothing is registered", async ({
  page,
}) => {
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);
  await openLabs(page);
  await labsSwitch(page).click();
  expect((await editorState(page)).labs).toEqual([fakeFeature.id]);

  await page.unroute(/\/src\/labs\/features\.ts/);
  await registerLabs(page, []);
  await page.reload();
  await gotoSampleEditor(page);
  await openProjectSettings(page);
  await expect(
    dialogOf(page).getByRole("navigation").getByRole("button"),
  ).toHaveText([
    "Robot",
    "Path Defaults",
    "Field",
    "Generator",
    "Event Triggers",
  ]);
  await expect(dialogOf(page)).not.toContainText("Labs");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("saved projects and exports are identical with a feature on or off", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "showDirectoryPicker");
    crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";
  });
  await page.clock.setFixedTime("2026-08-13T12:00:00-04:00");
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);

  const editRobotLength = async (length: string) => {
    await openProjectSettings(page);
    await dialogOf(page).getByLabel("Robot Length (m)").fill(length);
    await dialogOf(page).getByRole("button", { name: "Save" }).click();
    await expect(dialogOf(page)).toHaveCount(0);
    await expect
      .poll(() => savedProjects(page))
      .toMatch(new RegExp(`robot[^}]*length_meters[^0-9]*${length}[^0-9]`));
  };
  const capture = async () => {
    const { archive, project } = await editorState(page);
    return {
      archive,
      project,
      saved: await savedProjects(page),
      autos: await exportAutos(page),
    };
  };

  await editRobotLength("0.91");
  const off = await capture();
  await openLabs(page);
  await labsSwitch(page).click();
  await dialogOf(page).getByRole("button", { name: "Done" }).click();
  await editRobotLength("0.8");
  await editRobotLength("0.91");
  const on = await capture();
  expect((await editorState(page)).labs).toEqual([fakeFeature.id]);

  expect(on.project).toBe(off.project);
  expect(on.archive).toBe(off.archive);
  expect(on.saved).toBe(off.saved);
  expect(on.autos.equals(off.autos)).toBe(true);
  expect(on.saved + on.archive + on.autos.toString("latin1")).not.toContain(
    fakeFeature.id,
  );
});

test("switching keeps unsaved Settings edits and undo history", async ({
  page,
}) => {
  await page.clock.setFixedTime("2026-08-13T12:00:00-04:00");
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);
  await openProjectSettings(page);
  await dialogOf(page).getByLabel("Robot Width (m)").fill("0.77");
  await dialogOf(page).getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  const before = await editorState(page);
  expect(before.redo).toBe(1);

  await openProjectSettings(page);
  const length = dialogOf(page).getByLabel("Robot Length (m)");
  await length.fill("0.66");
  await labsButton(page).click();
  await labsSwitch(page).click();
  await expect(labsSwitch(page)).toBeChecked();
  expect(await editorState(page)).toEqual({
    ...before,
    labs: [fakeFeature.id],
  });
  await expect(
    dialogOf(page).getByRole("button", { name: "Save" }),
  ).toBeEnabled();
  await dialogOf(page).getByRole("button", { name: "Robot" }).click();
  await expect(length).toHaveValue("0.66");
  await dialogOf(page).getByRole("button", { name: "Cancel" }).click();

  expect(await editorState(page)).toEqual({
    ...before,
    labs: [fakeFeature.id],
  });
});

test("Labs works from the keyboard and fits small windows", async ({
  page,
}) => {
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);
  await openProjectSettings(page);
  await labsButton(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(labsSwitch(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(labsSwitch(page)).toBeChecked();
  await page.keyboard.press("Tab");
  const feedback = dialogOf(page).getByRole("link", {
    name: `Give feedback on ${fakeFeature.name}`,
  });
  await expect(feedback).toBeFocused();
  const href = new URL((await feedback.getAttribute("href"))!);
  expect(href.searchParams.get("title")).toBe(`[Labs: ${fakeFeature.name}] `);

  for (const viewport of [
    { width: 700, height: 480 },
    { width: 360, height: 560 },
  ]) {
    await page.setViewportSize(viewport);
    for (const control of [labsButton(page), labsSwitch(page), feedback]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    expect(
      await dialogOf(page)
        .locator(".config-dialog__content")
        .evaluate((content) => content.scrollWidth <= content.clientWidth),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialogOf(page)).toHaveCount(0);
});

test("projects saved before Labs open when preferences cannot be written", async ({
  page,
}) => {
  await registerLabs(page, []);
  await gotoSampleEditor(page);
  await savedProjects(page);
  await editorState(page);
  const saved = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open("bline-web-user-field-assets");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const reading = opening.result
            .transaction("user-data")
            .objectStore("user-data")
            .get("global");
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result.data);
          };
        };
      }),
  );
  expect(saved).toHaveProperty("completed_tour_ids");
  expect(saved).not.toHaveProperty("enabled_lab_ids");

  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "user-data") {
        throw new DOMException("Storage is full", "QuotaExceededError");
      }
      return put.apply(this, args);
    };
  });
  await page.reload();
  await expect(page.getByTestId("path-stage")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a feature that is on stays off during a lesson", async ({ page }) => {
  await registerLabs(page, [fakeFeature]);
  await gotoSampleEditor(page);
  await openLabs(page);
  await labsSwitch(page).click();
  await editorState(page);
  const featureOn = () =>
    page.evaluate(async (id) => {
      const { isLabsFeatureOn }: typeof import("../../src/state/labsStore") =
        await import(/* @vite-ignore */ "/src/state/labsStore.ts" as string);
      return isLabsFeatureOn(id as never);
    }, fakeFeature.id);
  expect(await featureOn()).toBe(true);

  await page.goto("/?lesson=handoff-modes");
  const lesson = page.getByTestId("tour-card");
  await expect(lesson).toBeVisible();
  expect(await featureOn()).toBe(false);
  await page.evaluate(async () => {
    const { tourStore }: typeof import("../../src/ui/tours/tourStore") =
      await import(/* @vite-ignore */ "/src/ui/tours/tourStore.ts" as string);
    tourStore.getState().exit();
  });
  await expect(lesson).toHaveCount(0);
  expect(await featureOn()).toBe(true);
});
