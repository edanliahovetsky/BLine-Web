import { describe, expect, test } from "vitest";
import {
  convertEditorProject,
  fieldCenterPose,
  findUnstatedFieldFrame,
  readFieldCenterElements,
  toFieldCenter,
} from "../../../src/core/io/fieldFrame";
import {
  deserializePath,
  serializePath,
} from "../../../src/core/io/projectSerde";
import { stringifyBLineJson } from "../../../src/core/io/blineJson";
import { createProjectConfig } from "../../../src/core/config/projectConfig";
import { headingFromDegrees } from "../../../src/core/model/heading";
import type { PathModel } from "../../../src/core/model/path";
import { simulatePathWithTrace } from "../../../src/core/sim";
import { shortestAngularDistance } from "../../../src/core/sim/simGeometry";
import cases from "../../fixtures/field-frame/cases.json";

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const headingGap = (left: number, right: number) =>
  Math.abs(Math.atan2(Math.sin(left - right), Math.cos(left - right)));
const oldField = { length_meters: 16.54, width_meters: 8.07 };

const withinHeadingTolerance = (content: unknown): unknown =>
  JSON.parse(JSON.stringify(content), (key, value: unknown) =>
    key === "rotation_radians" && typeof value === "number"
      ? expect.toSatisfy(
          (actual: number) =>
            headingGap(actual, value) <=
            cases.tolerances.converted_heading_radians,
        )
      : value,
  );

describe("shared field frame cases", () => {
  test.each(cases.frame_conversion)("$name", (entry) => {
    const moved = fieldCenterPose(
      {
        x_meters: entry.blue_corner.x_meters,
        y_meters: entry.blue_corner.y_meters,
        rotation_radians: radians(entry.blue_corner.heading_degrees),
      },
      {
        length_meters: entry.field_length_meters,
        width_meters: entry.field_width_meters,
      },
    );

    expect(
      Math.abs(moved.x_meters - entry.field_center.x_meters),
    ).toBeLessThanOrEqual(cases.tolerances.meters);
    expect(
      Math.abs(moved.y_meters - entry.field_center.y_meters),
    ).toBeLessThanOrEqual(cases.tolerances.meters);
    expect(
      headingGap(
        moved.rotation_radians,
        radians(entry.field_center.heading_degrees),
      ),
    ).toBeLessThanOrEqual(radians(cases.tolerances.degrees));
  });

  test.each(cases.path_files)("path file: $name", ({ file, load }) => {
    const open = () => deserializePath(file);
    if (load) {
      expect(open().path_elements).toHaveLength(2);
    } else {
      expect(open).toThrow();
    }
  });

  test.each(cases.path_conversion)("whole file: $name", (entry) => {
    const [converted] = toFieldCenter(
      [{ name: "path.json", content: entry.blue_corner_file }],
      {
        frame: "blue-corner",
        field: {
          length_meters: entry.field_length_meters,
          width_meters: entry.field_width_meters,
        },
      },
    );

    expect(converted?.content).toEqual(
      withinHeadingTolerance(entry.field_center_file),
    );
    expect(() => deserializePath(entry.blue_corner_file)).toThrow();
    expect(serializePath(deserializePath(converted?.content))).toMatchObject({
      path_elements: withinHeadingTolerance(
        entry.field_center_file.path_elements,
      ),
    });
  });
});

describe("converting documents", () => {
  const oldPath = {
    path_elements: [
      {
        type: "waypoint",
        translation_target: { x_meters: 1.27, y_meters: 2.035 },
        rotation_target: { rotation_radians: 0, profiled_rotation: true },
      },
      { type: "translation", x_meters: 4.27, y_meters: 3.035 },
    ],
  };
  const convert = (content: unknown) =>
    toFieldCenter([{ name: "file", content }], {
      frame: "blue-corner",
      field: oldField,
    })[0]?.content;

  test("does not move anything the second time", () => {
    const once = convert(oldPath);

    expect(
      findUnstatedFieldFrame([{ name: "file", content: once }]),
    ).toBeNull();
    expect(convert(once)).toEqual(once);
  });

  test("keeps the numbers when the path was already centered", () => {
    const [marked] = toFieldCenter([{ name: "file", content: oldPath }], {
      frame: "field-center",
    });

    expect(readFieldCenterElements(marked?.content, "file")).toEqual(
      oldPath.path_elements,
    );
  });

  test("moves linked targets and the preview start with the path", () => {
    expect(
      convert({
        schema_version: 1,
        paths: [
          {
            path_id: "a",
            editor_metadata: {
              preview: {
                start_pose: {
                  x_meters: 1.27,
                  y_meters: 2.035,
                  rotation_radians: 0,
                },
              },
              linked_targets: [{ element_index: 0, target_id: "t" }],
            },
          },
        ],
        linked_targets: [
          {
            target_id: "t",
            kind: "waypoint",
            x_meters: 0,
            y_meters: 0,
            rotation_radians: Math.PI / 2,
          },
          { target_id: "u", kind: "translation", x_meters: 1, y_meters: 1 },
        ],
      }),
    ).toEqual({
      schema_version: 2,
      paths: [
        {
          path_id: "a",
          editor_metadata: {
            preview: {
              start_pose: {
                x_meters: 7,
                y_meters: 2,
                rotation_radians: 3.14159,
              },
            },
            linked_targets: [{ element_index: 0, target_id: "t" }],
          },
        },
      ],
      linked_targets: [
        {
          target_id: "t",
          kind: "waypoint",
          x_meters: 8.27,
          y_meters: 4.035,
          rotation_radians: 1.5708 + 3.14159 - 2 * Math.PI,
        },
        {
          target_id: "u",
          kind: "translation",
          x_meters: 7.27,
          y_meters: 3.035,
        },
      ],
    });
  });

  test("each file states its own frame", () => {
    const project = {
      schema_version: 2,
      paths: [{ path_id: "a" }],
      linked_targets: [{ target_id: "t", x_meters: 1, y_meters: 1 }],
    };

    expect(
      findUnstatedFieldFrame([
        { name: "project.json", content: project },
        { name: "paths/old.json", content: oldPath },
      ]),
    ).toMatchObject({ pathCount: 1, example: { name: "paths/old.json" } });
    expect(convert(project)).toEqual(project);
  });

  test("a missing coordinate means the old corner", () => {
    const content = convert({ path_elements: [{ type: "translation" }] });

    expect(readFieldCenterElements(content, "file")).toEqual([
      { type: "translation", x_meters: 8.27, y_meters: 4.035 },
    ]);
  });

  test("files without positions need no answer", () => {
    expect(
      findUnstatedFieldFrame([
        { name: "config.json", content: { kinematic_constraints: {} } },
        { name: "paths/empty.json", content: { path_elements: [] } },
        {
          name: "project.json",
          content: { schema_version: 1, paths: [], linked_targets: [] },
        },
      ]),
    ).toBeNull();
  });

  test("converts unsaved editor state without file markers", () => {
    const project = {
      schema_version: 1,
      paths: [{ path_id: "a", path: oldPath }],
      linked_targets: [],
    };

    expect(
      convertEditorProject(project, { frame: "blue-corner", field: oldField }),
    ).toMatchObject({
      schema_version: 2,
      paths: [
        {
          path: {
            path_elements: [
              { translation_target: { x_meters: 7, y_meters: 2 } },
              { x_meters: 4, y_meters: 1 },
            ],
          },
        },
      ],
    });
  });
});

describe("half turns", () => {
  const turns = Array.from({ length: 360 }, (_, degrees) => {
    const start = degrees > 180 ? degrees - 360 : degrees;
    const end = start > 0 ? start - 180 : start + 180;
    return [start, end].map((value) =>
      Number(((value * Math.PI) / 180).toFixed(5)),
    ) as [number, number];
  });

  const save = (path: PathModel) => stringifyBLineJson(serializePath(path));
  const open = (text: string) => deserializePath(JSON.parse(text));
  const headings = (path: PathModel) =>
    path.path_elements.flatMap((element) =>
      element.type === "waypoint"
        ? [element.rotation_target.rotation_radians]
        : [],
    ) as [number, number];
  const oldPath = ([start, end]: [number, number]) => ({
    path_elements: [
      [1, start],
      [5, end],
    ].map(([x_meters, rotation_radians]) => ({
      type: "waypoint",
      translation_target: { x_meters, y_meters: 2 },
      rotation_target: { rotation_radians, profiled_rotation: true },
    })),
  });
  const converted = (turn: [number, number]) => {
    const [document] = toFieldCenter(
      [{ name: "Turn.json", content: oldPath(turn) }],
      {
        frame: "blue-corner",
        field: { length_meters: 16.54, width_meters: 8.07 },
      },
    );
    return deserializePath(document.content);
  };
  const direction = ([start, end]: [number, number]) =>
    Math.sign(shortestAngularDistance(end, start));

  test.each(cases.half_turns)("shared case: $name", (entry) => {
    const tolerance = cases.tolerances.converted_heading_radians;
    const first = converted([
      entry.blue_corner.start_radians,
      entry.blue_corner.end_radians,
    ]);
    const second = open(save(open(save(first))));

    for (const path of [first, second]) {
      const [start, end] = headings(path);
      expect(
        headingGap(start, entry.field_center.start_radians),
      ).toBeLessThanOrEqual(tolerance);
      expect(
        headingGap(end, entry.field_center.end_radians),
      ).toBeLessThanOrEqual(tolerance);
      expect(direction([start, end])).toBe(Math.sign(entry.turn_degrees));
    }
  });

  test.each(cases.half_turns_with_one_edited_heading)(
    "shared case: $name",
    (entry) => {
      const expected = [
        entry.field_center.start_radians,
        entry.field_center.end_radians,
      ] as [number, number];
      const written = open(
        JSON.stringify({
          path_elements: { field_center: oldPath(expected).path_elements },
        }),
      );
      const reopened = headings(open(save(open(save(written)))));

      reopened.forEach((heading, index) =>
        expect(headingGap(heading, expected[index])).toBeLessThanOrEqual(
          cases.tolerances.converted_heading_radians,
        ),
      );
      expect(direction(reopened)).toBe(Math.sign(entry.turn_degrees));
    },
  );

  test("no half turn is an exact tie, whichever headings were converted or typed", () => {
    for (const [start, end] of turns) {
      const typed = [
        headingFromDegrees((start * 180) / Math.PI),
        headingFromDegrees((end * 180) / Math.PI),
      ];
      const moved = headings(converted([end, start]));
      for (const from of [typed[0], moved[0]]) {
        for (const to of [typed[1], moved[1]]) {
          expect(
            Math.PI - Math.abs(shortestAngularDistance(to, from)),
            `turn from ${from} to ${to}`,
          ).toBeGreaterThan(1e-7);
        }
      }
    }
  });

  test.each([
    { field: "rotational", flip: (h: number) => h + Math.PI, sign: 1 },
    { field: "mirrored", flip: (h: number) => Math.PI - h, sign: -1 },
  ])(
    "red matches blue on a $field field after one heading is edited",
    ({ flip, sign }) => {
      for (const [start, end] of turns) {
        const typed = [start, end].map((heading) =>
          headingFromDegrees(Math.round((heading * 180) / Math.PI)),
        ) as [number, number];
        const moved = headings(converted([end, start]));
        const paths: [number, number][] = [
          moved,
          [typed[0], moved[1]],
          [moved[0], typed[1]],
          typed,
        ];
        for (const path of paths) {
          expect(
            direction([flip(path[0]), flip(path[1])]),
            `turn from ${path[0]} to ${path[1]}`,
          ).toBe(sign * direction(path));
        }
      }
    },
  );

  test("never reverses a turn, however often the path is saved and reopened", () => {
    for (const turn of turns) {
      const first = converted(turn);
      const second = open(save(first));
      const third = open(save(second));
      expect(
        [first, second, third].map((path) => direction(headings(path))),
        `turn ${turn.join(" to ")}`,
      ).toEqual([direction(turn), direction(turn), direction(turn)]);
      expect(headings(third)).toEqual(headings(first));
    }
  });

  test("previews the robot turning the same way as before", () => {
    const config = createProjectConfig();
    const firstTurn = (path: PathModel) => {
      const trace = simulatePathWithTrace(path, config).trace;
      const start = trace[0].theta_rad;
      const moved = trace.find(
        ({ theta_rad }) =>
          Math.abs(shortestAngularDistance(theta_rad, start)) > 0.2,
      );
      return Math.sign(shortestAngularDistance(moved!.theta_rad, start));
    };
    for (const turn of turns.filter((_, index) => index % 15 === 0)) {
      const before = deserializePath(
        toFieldCenter([{ name: "Turn.json", content: oldPath(turn) }], {
          frame: "field-center",
        })[0].content,
      );
      expect(
        firstTurn(open(save(converted(turn)))),
        `turn ${turn.join(" to ")}`,
      ).toBe(firstTurn(before));
    }
  });
});
