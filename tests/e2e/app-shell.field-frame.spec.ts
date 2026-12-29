import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const saved = (name: string) =>
  readFileSync(
    new URL(`../fixtures/field-frame/v1.0.0/${name}`, import.meta.url),
    "utf8",
  );
const browserStorage = JSON.parse(saved("browser-storage.json")) as Record<
  string,
  string
>;
const recordKey = `bline-web:workspace:${browserStorage["bline-web:current-workspace"]}`;

async function openWithSavedProject(page: Page) {
  await page.goto("/");
  await page.evaluate((entries) => {
    localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  }, browserStorage);
  await page.reload();
}

function question(page: Page) {
  return page.getByRole("dialog", { name: /Where is X 0, Y 0/ });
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
  await ask.getByRole("radio", { name: /The blue corner/ }).check();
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
    await question(page)
      .getByRole("radio", { name: /The blue corner/ })
      .check();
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
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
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
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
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
  await question(page).getByRole("button", { name: "Keep numbers" }).click();
  await expect(
    page.getByRole("dialog", { name: "1 path marked as 2027" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import / Export" }).click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Import Path..." }).click();
  await (
    await choosing
  ).setFiles({
    name: "Older.json",
    mimeType: "application/json",
    buffer: Buffer.from(saved("path.json")),
  });
  await question(page)
    .getByRole("radio", { name: /The blue corner/ })
    .check();
  await question(page).getByRole("button", { name: "Convert paths" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByTestId("current-path-status")).toContainText("Older");
  await expect.poll(() => anchors(page)).toEqual(converted);
});
