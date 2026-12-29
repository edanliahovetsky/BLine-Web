import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const saved = (name: string, version = "v1.0.0") =>
  readFileSync(
    new URL(`../fixtures/field-frame/${version}/${name}`, import.meta.url),
    "utf8",
  );
const beforeV1 = "v0.1.0-alpha.12";
const browserStorage = JSON.parse(saved("browser-storage.json")) as Record<
  string,
  string
>;
const recordKey = `bline-web:workspace:${browserStorage["bline-web:current-workspace"]}`;

async function openWithSavedProject(page: Page, storage = browserStorage) {
  await page.goto("/");
  await page.evaluate((entries) => {
    localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  }, storage);
  await page.reload();
}

function question(page: Page) {
  return page.getByRole("dialog", { name: /Where is X 0, Y 0/ });
}

async function chooseBlueCorner(page: Page, field = "REBUILT 2026") {
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
  await expect(drawnOn(page)).toHaveText("Choose a field");
  await expect(
    question(page).getByRole("button", { name: "Convert paths" }),
  ).toBeDisabled();
  await drawnOn(page).click();
  await page.getByRole("option", { name: field }).click();
}

function drawnOn(page: Page) {
  return question(page).getByRole("combobox", {
    name: "Field they were drawn on",
  });
}

async function importPath(page: Page, text: string) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import / Export" }).click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Import Path..." }).click();
  await (
    await choosing
  ).setFiles({
    name: "Older.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
}

async function anchors(page: Page) {
  return page.evaluate(async () => {
    const { projectStore, activePathForProjectStore } = await import(
      /* @vite-ignore */ "/src/state/projectStore.ts" as string
    );
    const path = activePathForProjectStore(projectStore.getState())?.path;
    return path?.path_elements
      .map((element: Record<string, unknown>) =>
        element.type === "waypoint" ? element.translation_target : element,
      )
      .filter((point: object) => "x_meters" in point)
      .map((point: { x_meters: number; y_meters: number }) => [
        point.x_meters,
        point.y_meters,
      ]);
  });
}

async function firstHeading(page: Page) {
  return page.evaluate(async () => {
    const { projectStore, activePathForProjectStore } = await import(
      /* @vite-ignore */ "/src/state/projectStore.ts" as string
    );
    return activePathForProjectStore(projectStore.getState())?.path
      .path_elements[0].rotation_target.rotation_radians;
  });
}

const converted = [
  [2.57, 1.535],
  [1.27, 0.035],
  [-1.33, 0.035],
  [-2.63, -1.465],
];

test("converts a project saved by v1.0.0 once and says what changed", async ({
  page,
}) => {
  await openWithSavedProject(page);

  const ask = question(page);
  await expect(ask).toContainText("Sample Project");
  await expect(
    ask.getByRole("button", { name: "Convert paths" }),
  ).toBeDisabled();
  await chooseBlueCorner(page);
  await expect(ask).toContainText("X 5.70, Y 2.50, 45°");
  await expect(ask).toContainText("X 2.57, Y 1.54, -135°");
  await ask.getByRole("button", { name: "Convert paths" }).click();

  const notice = page.getByRole("dialog", {
    name: "1 path converted for 2027",
  });
  await expect(notice).toContainText(
    "Don’t open these files in older editors.",
  );
  const downloading = page.waitForEvent("download");
  await notice.getByRole("button", { name: "Download original" }).click();
  await downloading;
  await notice.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => anchors(page)).toEqual(converted);

  await page.reload();
  await expect(page.getByTestId("path-stage")).toBeVisible();
  await expect.poll(() => anchors(page)).toEqual(converted);
  await expect(question(page)).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test("converts a project from before v1.0.0 with the field it recorded", async ({
  page,
}) => {
  await openWithSavedProject(
    page,
    JSON.parse(saved("browser-storage.json", beforeV1)),
  );
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
  await expect(drawnOn(page)).toHaveText("Reefscape 2025 (17.55 × 8.05 m)");
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect
    .poll(async () => (await anchors(page))[0])
    .toEqual([7.505, 1.99]);
});

test("offers the custom field an archive from before v1.0.0 recorded", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import / Export" }).click();
  const choosing = page.waitForEvent("filechooser");
  await page
    .getByRole("menuitem", { name: "Import Project Archive..." })
    .click();
  await (
    await choosing
  ).setFiles({
    name: "Shop.bline-project.json",
    mimeType: "application/json",
    buffer: Buffer.from(saved("archive-custom-field.json", beforeV1)),
  });
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
  await expect(drawnOn(page)).toHaveText("Shop half field (12.00 × 8.00 m)");
  await expect(question(page)).toContainText("X 4.73, Y 1.97, 180°");
});

test("finds the field a desktop folder was drawn on by its project, not its location", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByTestId("start-center")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.evaluate(async () => {
    const { rememberSelectedFieldBackground } = await import(
      /* @vite-ignore */ "/src/userData/index.ts" as string
    );
    const { fieldFrameStore } = await import(
      /* @vite-ignore */ "/src/state/fieldFrameStore.ts" as string
    );
    rememberSelectedFieldBackground("team-project", "frc2025-reefscape");
    void fieldFrameStore.getState().ask({
      sourceId: "/robot/src/main/deploy/autos",
      sourceName: "autos",
      pathCount: 1,
      example: null,
      storedProjectId: "team-project",
      range: { x_meters: { min: 0, max: 1 }, y_meters: { min: 0, max: 1 } },
      recordedField: {
        projectId: "team-project",
        fieldId: null,
        customFields: [],
        gridSize: null,
      },
    });
  });
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
  await expect(drawnOn(page)).toHaveText("Reefscape 2025 (17.55 × 8.05 m)");
});

test("asks again before keeping numbers that would be off the field", async ({
  page,
}) => {
  await openWithSavedProject(page);
  const keep = question(page).getByRole("button", { name: "Keep numbers" });
  await question(page)
    .getByRole("radio", { name: /The center of the field/ })
    .check();
  await expect(keep).toBeDisabled();
  await question(page)
    .getByRole("checkbox", { name: /Some points would be off the field/ })
    .check();
  await keep.click();
  await expect(
    page.getByRole("dialog", { name: "1 path marked as 2027" }),
  ).toContainText("Picked the wrong answer? Download the original");
});

test("asks again before converting numbers that already look centered", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Sample path/ }).click();
  await expect(page.getByTestId("path-stage")).toBeVisible();
  await importPath(
    page,
    JSON.stringify([
      { type: "translation", x_meters: -5, y_meters: -2 },
      { type: "translation", x_meters: -3, y_meters: 1 },
    ]),
  );
  await chooseBlueCorner(page);
  const convert = question(page).getByRole("button", { name: "Convert paths" });
  await expect(convert).toBeDisabled();
  const confirm = question(page).getByRole("checkbox", {
    name: /These may already be center numbers/,
  });
  await confirm.check();
  await expect(convert).toBeEnabled();

  await question(page)
    .getByRole("radio", { name: /The center of the field/ })
    .check();
  await expect(confirm).toHaveCount(0);
  await question(page).getByRole("button", { name: "Keep numbers" }).click();
  await expect(
    page.getByRole("dialog", { name: "1 path marked as 2027" }),
  ).toBeVisible();
});

test("does not guess an imported project's field from the picture it has now", async ({
  page,
}) => {
  await openWithSavedProject(page);
  await chooseBlueCorner(page, "Reefscape 2025 (17.55");
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.evaluate(async (projectId) => {
    const { rememberSelectedFieldBackground } = await import(
      /* @vite-ignore */ "/src/userData/index.ts" as string
    );
    rememberSelectedFieldBackground(projectId, "frc2026-rebuilt");
  }, browserStorage["bline-web:current-workspace"]);

  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import / Export" }).click();
  const choosing = page.waitForEvent("filechooser");
  await page
    .getByRole("menuitem", { name: "Import Project Archive..." })
    .click();
  await (
    await choosing
  ).setFiles({
    name: "Again.bline-project.json",
    mimeType: "application/json",
    buffer: Buffer.from(saved("archive.json")),
  });
  await chooseBlueCorner(page);
});

test("leaves a project alone when the user picks Not now", async ({ page }) => {
  await openWithSavedProject(page);
  await question(page).getByRole("button", { name: "Not now" }).last().click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByTestId("start-center")).toBeVisible();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), recordKey),
  ).toBe(browserStorage[recordKey]);
});

test("says so when the browser has no room to convert, then converts once it does", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("bline-web:original:") && !sessionStorage.room) {
        throw new DOMException("Full", "QuotaExceededError");
      }
      write.call(this, key, value);
    };
  });
  await openWithSavedProject(page);
  const convert = async () => {
    await chooseBlueCorner(page);
    await question(page).getByRole("button", { name: "Convert paths" }).click();
  };
  await convert();

  await expect(page.getByRole("alert")).toHaveText(
    "“Sample Project” wasn’t converted. This browser’s storage is full. Delete a project you don’t need, then open this one again.",
  );
  await expect(question(page)).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), recordKey),
  ).toBe(browserStorage[recordKey]);

  await page.evaluate(() => sessionStorage.setItem("room", "1"));
  await page.getByRole("button", { name: /Sample Project/ }).click();
  await convert();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(() => anchors(page)).toEqual(converted);
});

test("undo after an edit stops at the converted path", async ({ page }) => {
  await openWithSavedProject(page);
  await chooseBlueCorner(page);
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeDisabled();

  await page.getByTestId("path-element-row-0").click();
  await page.getByLabel("X (m)").fill("3");
  await page.getByLabel("X (m)").press("Enter");
  await expect.poll(async () => (await anchors(page))[0]).toEqual([3, 1.535]);
  await undo.click();
  await expect.poll(() => anchors(page)).toEqual(converted);
  await expect(undo).toBeDisabled();
});

test("clicking through a converted heading leaves it exact, and typing one rounds it", async ({
  page,
}) => {
  await openWithSavedProject(page);
  await chooseBlueCorner(page);
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByTestId("path-element-row-0").click();
  const heading = page.getByLabel("Rotation (deg)");
  await expect(heading).toHaveValue("-135");
  await heading.click();
  await page.getByLabel("X (m)").click();
  await heading.click();
  await heading.press("Enter");
  expect(await firstHeading(page)).toBe(0.7854 + 3.14159 - 2 * Math.PI);
  await page.getByLabel("Y (m)").click();
  await heading.click();
  expect((await anchors(page))[0]).toEqual([2.57, 1.535]);

  await heading.fill("60");
  await heading.press("Enter");
  await expect.poll(() => firstHeading(page)).toBe(1.0472);
});

test("asks before importing one older path into a new project", async ({
  page,
}) => {
  await openWithSavedProject(page);
  await question(page)
    .getByRole("radio", { name: /The center/ })
    .check();
  await expect(question(page)).toContainText("Still have the original files?");
  await question(page).getByRole("checkbox").check();
  await question(page).getByRole("button", { name: "Keep numbers" }).click();
  await expect(
    page.getByRole("dialog", { name: "1 path marked as 2027" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await importPath(page, saved("path.json"));
  await chooseBlueCorner(page);
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByTestId("current-path-status")).toContainText("Older");
  await expect.poll(() => anchors(page)).toEqual(converted);
});
