import { expect, test, type Locator, type Page } from "@playwright/test";
import { canvasNodePosition } from "./support/app-shell-canvas";
import { openConstraintsTab } from "./support/app-shell-constraints";
import { gotoSampleEditor, requiredBox } from "./support/app-shell-shared";

const row = (page: Page, index: number) =>
  page.getByTestId(`path-element-row-${index}`);
const chip = (page: Page, index: number) =>
  page.getByTestId(`handoff-radius-chip-${index}`);
const speed = (page: Page, index: number) =>
  page.getByTestId(`constraint-range-max_velocity_meters_per_sec-${index}`);
const tool = (page: Page, name: string) =>
  page.getByRole("button", { name: `${name} tool` });
const box = (page: Page, name: string | RegExp) =>
  page.getByRole("spinbutton", { name, exact: true });
const speedMode = (page: Page) =>
  page.getByRole("group", { name: "Velocity constraint mode" });
const handoffMode = (page: Page) =>
  page.getByRole("group", { name: "Handoff distance source" });

async function setMode(group: Locator, mode: "Auto" | "Manual") {
  const button = group.getByRole("button", { name: mode, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

async function selectPointThenConstraints(page: Page) {
  await row(page, 1).click();
  await openConstraintsTab(page);
}

async function addConstraint(page: Page, name: string) {
  await openConstraintsTab(page);
  await page.getByRole("button", { name: "Add constraint" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function selectBoth(first: Locator, second: Locator) {
  await first.click();
  await second.click({ modifiers: ["Shift"] });
}

function contents(page: Page) {
  return page.evaluate(async () => {
    const {
      activePathForProjectStore,
      projectStore,
    }: typeof import("../../src/state/projectStore") = await import(
      /* @vite-ignore */ "/src/state/projectStore.ts" as string
    );
    const { path } = activePathForProjectStore(projectStore.getState())!;
    return {
      types: path.path_elements.map(({ type }) => type),
      limits: path.ranged_constraints.map(
        ({ key, start_ordinal, end_ordinal }) =>
          `${key} ${start_ordinal}-${end_ordinal}`,
      ),
    };
  });
}

async function typeLikeAPerson(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press(text[0]);
  await page.waitForTimeout(900);
  await page.keyboard.type(text.slice(1), { delay: 180 });
  await page.keyboard.press("Backspace");
}

const boxes: {
  name: string;
  open(page: Page): Promise<void>;
  field(page: Page): Locator;
  text?: string;
}[] = [
  ...["X (m)", "Y (m)", "Rotation (deg)"].map((label) => ({
    name: `a waypoint's ${label}`,
    open: (page: Page) => row(page, 0).click(),
    field: (page: Page) => box(page, label),
  })),
  ...["X (m)", "Y (m)"].map((label) => ({
    name: `a translation's ${label}`,
    open: (page: Page) => row(page, 1).click(),
    field: (page: Page) => box(page, label),
  })),
  {
    name: "a rotation's position",
    open: (page) => row(page, 2).click(),
    field: (page) => box(page, "Rotation Pos (0-1)"),
    text: "0.45",
  },
  {
    name: "an event's position",
    open: (page) => row(page, 4).click(),
    field: (page) => box(page, "Event Pos (0-1)"),
    text: "0.45",
  },
  {
    name: "an event's Lib Key",
    open: (page) => row(page, 4).click(),
    field: (page) => page.getByRole("combobox", { name: "Lib Key" }),
    text: "4cv2",
  },
  ...(["Auto", "Manual"] as const).flatMap((mode) => [
    {
      name: `a handoff on ${mode}`,
      open: async (page: Page) => {
        await selectPointThenConstraints(page);
        await setMode(handoffMode(page), mode);
      },
      field: (page: Page) => box(page, "Handoff distance 2 (m)"),
    },
    {
      name: `a speed limit on ${mode}`,
      open: async (page: Page) => {
        await openConstraintsTab(page);
        await speed(page, 1).click();
        await setMode(speedMode(page), mode);
      },
      field: (page: Page) => box(page, "Constraint 2 value"),
    },
  ]),
  {
    name: "several handoffs",
    open: async (page) => {
      await openConstraintsTab(page);
      await selectBoth(chip(page, 1), chip(page, 3));
    },
    field: (page) => box(page, "Selected handoff radii value"),
  },
  {
    name: "several speed limits",
    open: async (page) => {
      await openConstraintsTab(page);
      await selectBoth(speed(page, 0), speed(page, 1));
    },
    field: (page) => box(page, "Selected Max Velocity values"),
  },
  {
    name: "an acceleration limit",
    open: (page) => addConstraint(page, "Max Acceleration"),
    field: (page) =>
      page
        .getByTestId("constraint-card-max_acceleration_meters_per_sec2")
        .getByRole("spinbutton"),
  },
  {
    name: "an end tolerance",
    open: (page) => addConstraint(page, "End Translation Tolerance"),
    field: (page) => box(page, "End Translation Tolerance"),
  },
];

for (const { name, open, field, text = "2.45" } of boxes) {
  test(`keeps every key typed into ${name}`, async ({ page }) => {
    await gotoSampleEditor(page);
    await open(page);
    const before = await contents(page);
    const { x, y, width, height } = await requiredBox(field(page));
    await page.mouse.click(x + width / 2, y + height / 2);
    await typeLikeAPerson(page, text);

    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(text.slice(0, -1));
    const after = await contents(page);
    expect(after.types).toEqual(before.types);
    if (/limit|handoff/.test(name)) expect(after.limits).toEqual(before.limits);
    await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
  });
}

test("keeps a speed on the limit being typed while others regenerate", async ({
  page,
}) => {
  await gotoSampleEditor(page);
  await openConstraintsTab(page);
  await speed(page, 0).click();
  await setMode(speedMode(page), "Manual");
  await box(page, "Constraint 1 value").fill("2");
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByTestId("constraint-card-max_velocity_meters_per_sec")
      .getByRole("status"),
  ).toHaveText("Up to date");

  await speed(page, 1).click();
  await box(page, "Constraint 2 value").click();
  await typeLikeAPerson(page, "2.55");
  await page.keyboard.press("Enter");
  await expect(speed(page, 0)).toContainText("2 m/s");
  await expect(speed(page, 1)).toContainText("2.5 m/s");
});

test("regenerates once the box is left", async ({ page }) => {
  await gotoSampleEditor(page);
  await openConstraintsTab(page);
  const status = page
    .getByTestId("constraint-card-max_velocity_meters_per_sec")
    .getByRole("status");
  await expect(status).toHaveText("Up to date");
  await speed(page, 1).click();
  const value = box(page, "Constraint 2 value");
  for (const leave of ["Enter", "Tab"]) {
    await value.click();
    await typeLikeAPerson(page, leave === "Tab" ? "1.55" : "2.55");
    await page.waitForTimeout(600);
    await expect(status).toHaveText("Path changed");
    await page.keyboard.press(leave);
    await expect(status).toHaveText("Up to date");
  }
});

test("leaves an Auto value alone when its box is only visited", async ({
  page,
}) => {
  await gotoSampleEditor(page);
  await openConstraintsTab(page);
  for (const [tile, group, label] of [
    [chip(page, 1), handoffMode(page), "Handoff distance 2 (m)"],
    [speed(page, 1), speedMode(page), "Constraint 2 value"],
  ] as const) {
    await tile.click();
    const auto = group.getByRole("button", { name: "Auto", exact: true });
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    for (const leave of ["Tab", "Escape", "Enter"]) {
      await box(page, label).click();
      await page.keyboard.press(leave);
      await expect(auto).toHaveAttribute("aria-pressed", "true");
    }
  }
});

for (const { name, open, field } of [
  {
    name: "a point's X",
    open: (page: Page) => row(page, 1).click(),
    field: (page: Page) => box(page, "X (m)"),
  },
  {
    name: "a speed limit",
    open: async (page: Page) => {
      await openConstraintsTab(page);
      await speed(page, 1).click();
    },
    field: (page: Page) => box(page, "Constraint 2 value"),
  },
]) {
  test(`ignores keys after a click on the switched-off box of ${name} @webkit-canvas`, async ({
    page,
  }) => {
    await gotoSampleEditor(page);
    await open(page);
    const before = await contents(page);
    await field(page).evaluate((input: HTMLInputElement) => {
      input.disabled = true;
    });
    const { x, y, width, height } = await requiredBox(field(page));
    await page.mouse.click(x + width / 3, y + height / 2);
    for (const key of ["4", "Backspace", "Delete", "ArrowUp"]) {
      await page.keyboard.press(key);
    }
    expect(await contents(page)).toEqual(before);
    await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
  });

  test(`gives the shortcuts back after typing ${name} and pressing Enter @webkit-canvas`, async ({
    page,
  }) => {
    await gotoSampleEditor(page);
    await open(page);
    await field(page).click();
    await typeLikeAPerson(page, "2.45");
    await page.keyboard.press("Enter");
    await page.keyboard.press("4");
    await expect(tool(page, "Event")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("v");
    await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Shift+?");
    const help = page.getByRole("dialog");
    await expect(help).toBeVisible();
    await help.getByRole("button", { name: /close/i }).click();
    await expect(help).toHaveCount(0);
  });
}

test("moves the point and the selection by key after typing X and pressing Enter", async ({
  page,
}) => {
  await gotoSampleEditor(page);
  await row(page, 1).click();
  const x = box(page, "X (m)");
  await x.click();
  await typeLikeAPerson(page, "2.45");
  await page.keyboard.press("Enter");
  await expect(x).toHaveValue("2.4");
  await page.keyboard.press("ArrowRight");
  await expect(x).not.toHaveValue("2.4");
  await page.keyboard.press("]");
  await expect(row(page, 2)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("[");
  await expect(row(page, 1)).toHaveAttribute("aria-pressed", "true");
});

const limitStatus = (page: Page) =>
  page
    .getByTestId("constraint-card-max_velocity_meters_per_sec")
    .getByRole("status");

async function typeSpeed(page: Page, index: number, text: string) {
  await speed(page, index).click();
  await box(page, `Constraint ${index + 1} value`).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text, { delay: 180 });
}

for (const pause of [0, 1_000]) {
  test(`leaves the box when another limit is clicked after ${pause} ms @webkit-canvas`, async ({
    page,
  }) => {
    await gotoSampleEditor(page);
    await openConstraintsTab(page);
    await typeSpeed(page, 1, "2.4");
    await page.waitForTimeout(pause);
    await speed(page, 0).click();
    const first = box(page, "Constraint 1 value");
    await expect(first).toHaveValue("2.25");
    await expect(first).not.toBeFocused();
    await expect(limitStatus(page)).toHaveText("Up to date");

    await first.click();
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await expect(speed(page, 0)).toContainText("2.2 m/s");
    await expect(speed(page, 1)).toContainText("2.4 m/s");

    await speed(page, 1).click();
    await page.keyboard.press("Delete");
    await expect(speed(page, 1)).toHaveCount(0);
    await expect(speed(page, 0)).toContainText("2.2 m/s");
  });
}

test("regenerates when the last key leaves the number as it was", async ({
  page,
}) => {
  await gotoSampleEditor(page);
  await openConstraintsTab(page);
  for (const [first, rest] of [
    ["3", ".0"],
    ["2.50", ""],
  ]) {
    await typeSpeed(page, 1, first);
    await page.waitForTimeout(rest ? 900 : 0);
    await page.keyboard.type(rest, { delay: 180 });
    await page.keyboard.press("Enter");
    await expect(limitStatus(page)).toHaveText("Up to date");
  }
});

for (const leaving of ["saving", "reloading"]) {
  test(`keeps current automatic limits when ${leaving} from inside a box`, async ({
    page,
  }) => {
    await gotoSampleEditor(page);
    await openConstraintsTab(page);
    await typeSpeed(page, 1, "1.2");
    await page.waitForTimeout(1_500);
    if (leaving === "saving") {
      await page.keyboard.press("ControlOrMeta+s");
      await expect(limitStatus(page)).toHaveText("Up to date");
      await page.keyboard.press("Backspace");
      await expect(speed(page, 1)).toContainText("1.2 m/s");
      await page.waitForTimeout(500);
    }
    await page.reload();
    await openConstraintsTab(page);
    await expect(speed(page, 1)).toContainText("1.2 m/s");
    await expect(limitStatus(page)).toHaveText("Up to date");
  });
}

test("gives the shortcuts back once the box is gone", async ({ page }) => {
  await gotoSampleEditor(page);
  const usesEventTool = async () => {
    await page.keyboard.press("4");
    await expect(tool(page, "Event")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("v");
  };
  await row(page, 1).click();
  await box(page, "X (m)").click();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(box(page, "X (m)")).toHaveCount(0);
  await usesEventTool();
  await page.keyboard.press("ControlOrMeta+b");

  await openConstraintsTab(page);
  await typeSpeed(page, 1, "2.4");
  await page.getByRole("button", { name: "Delete constraint 2" }).click();
  await expect(speed(page, 1)).toHaveCount(0);
  await usesEventTool();
});

test("still deletes and switches tools after a click on the field or a row @webkit-canvas", async ({
  page,
}) => {
  await gotoSampleEditor(page);
  const point = async () => {
    const stage = await requiredBox(page.getByTestId("path-stage-canvas"));
    const { x, y } = await canvasNodePosition(page, "path-element-node-1");
    await page.mouse.click(stage.x + x, stage.y + y);
  };
  for (const [select, removed] of [
    [() => row(page, 1).click(), "types"],
    [point, "types"],
    [
      async () => {
        await openConstraintsTab(page);
        await page
          .getByTestId("path-stage-canvas")
          .click({ position: { x: 300, y: 30 } });
        await speed(page, 1).click();
      },
      "limits",
    ],
  ] as const) {
    await row(page, 0).click();
    await box(page, "X (m)").click();
    await page.keyboard.press("Enter");
    await select();
    const before = (await contents(page))[removed].length;
    await page.keyboard.press("Delete");
    await expect
      .poll(async () => (await contents(page))[removed].length)
      .toBe(before - 1);
    await page.getByRole("button", { name: "Undo", exact: true }).click();

    await select();
    await page.keyboard.press("4");
    await expect(tool(page, "Event")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("v");
    await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("tab", { name: "Elements", exact: true }).click();
  }
});
