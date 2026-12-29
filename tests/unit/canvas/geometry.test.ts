import { describe, expect, it } from "vitest";
import { createProjectDocument } from "../../../src/core/io/projectSchema";
import {
  createEventTrigger,
  createPathModel,
  createRotationTarget,
  createTranslationTarget,
  createWaypoint,
  getHandoffRadiusSource,
} from "../../../src/core/model/path";
import {
  anchorNodeExclusionRadiusPx,
  clipStagePolyline,
  createFieldViewport,
  fieldImageStageRect,
  clampModelPoint,
  getElementHeadingRadians,
  getElementPosition,
  pathPositionOverrides,
  getNeighborAnchorPositions,
  interpolateSegmentPosition,
  projectPointToSegmentRatio,
  getRenderableElementPositions,
  headingToStageRadians,
  headingTowardStagePoint,
  modelToStagePoint,
  screenStepToModel,
  stageToModelPoint,
  stagePointsDiffer,
} from "../../../src/canvas/geometry";
import {
  createSetHandoffRadiusCommand,
  createSetHandoffRadiiCommand,
  updatePathElementHandoffRadius,
} from "../../../src/canvas/modelSync";
import {
  firstDomainIndexForConstraintRange,
  pathIndexesForConstraintRange,
} from "../../../src/canvas/constraintRange";

describe("canvas geometry", () => {
  it("places and drags leading events relative to the preview origin without adding a selectable element", () => {
    const path = createPathModel({
      preview: {
        start_pose: { x_meters: 2, y_meters: 1, rotation_radians: 0 },
      },
      path_elements: [
        createEventTrigger({ t_ratio: 0.5 }),
        createRotationTarget({ t_ratio: 0.75 }),
        createTranslationTarget({ x_meters: 6, y_meters: 3 }),
      ],
    });
    const overrides = pathPositionOverrides(path);
    expect(getElementPosition(path.path_elements, 0, overrides)).toEqual({
      x_meters: 4,
      y_meters: 2,
    });
    const neighbors = getNeighborAnchorPositions(
      path.path_elements,
      1,
      overrides,
    )!;
    expect(
      projectPointToSegmentRatio(
        { x_meters: 5, y_meters: 2.5 },
        neighbors.previous,
        neighbors.next,
      ),
    ).toBe(0.75);
    expect(
      getRenderableElementPositions(path.path_elements, overrides).map(
        (value) => value.index,
      ),
    ).toEqual([0, 1, 2]);
    const moved = pathPositionOverrides(
      path,
      new Map([[-1, { x_meters: 4, y_meters: 1 }]]),
    );
    expect(getElementPosition(path.path_elements, 0, moved)).toEqual({
      x_meters: 5,
      y_meters: 2,
    });
    expect(path.preview?.start_pose?.x_meters).toBe(2);
  });
  it("distinguishes a real pointer move from a zero-distance event", () => {
    expect(stagePointsDiffer({ x: 12, y: 8 }, { x: 12, y: 8 })).toBe(false);
    expect(stagePointsDiffer({ x: 12, y: 8 }, { x: 12.01, y: 8 })).toBe(true);
  });

  it("draws field center in the middle, blue on the left, and headings the way the robot faces", () => {
    const viewport = createFieldViewport({ width: 1000, height: 600 }, 24, {
      length_meters: 10,
      width_meters: 5,
      coordinate_offset_meters: 0,
    });
    const center = modelToStagePoint({ x_meters: 0, y_meters: 0 }, viewport);
    expect(center).toEqual({ x: 500, y: 300 });
    const robot = { x_meters: 1, y_meters: -1 };
    for (const heading of [0, Math.PI / 6, Math.PI / 2, -2.5]) {
      const ahead = modelToStagePoint(
        {
          x_meters: robot.x_meters + Math.cos(heading),
          y_meters: robot.y_meters + Math.sin(heading),
        },
        viewport,
      );
      const from = modelToStagePoint(robot, viewport);
      const drawn = headingToStageRadians(heading);
      expect(ahead.x - from.x).toBeCloseTo(Math.cos(drawn) * viewport.scale, 6);
      expect(ahead.y - from.y).toBeCloseTo(Math.sin(drawn) * viewport.scale, 6);
      const dragged = headingTowardStagePoint(from, ahead);
      expect(Math.cos(dragged - heading)).toBeCloseTo(1, 9);
    }
    const blueWall = modelToStagePoint({ x_meters: 5, y_meters: 0 }, viewport);
    expect(blueWall.x).toBeLessThan(center.x);
  });

  it("moves the way the arrow key points on screen", () => {
    const viewport = createFieldViewport({ width: 1000, height: 600 });
    const right = screenStepToModel(1, 0);
    const up = screenStepToModel(0, 1);
    const origin = modelToStagePoint({ x_meters: 0, y_meters: 0 }, viewport);
    expect(modelToStagePoint(right, viewport).x).toBeGreaterThan(origin.x);
    expect(modelToStagePoint(right, viewport).y).toBeCloseTo(origin.y, 9);
    expect(modelToStagePoint(up, viewport).y).toBeLessThan(origin.y);
    expect(modelToStagePoint(up, viewport).x).toBeCloseTo(origin.x, 9);
  });

  it("round-trips model coordinates through stage coordinates", () => {
    const viewport = createFieldViewport({ width: 960, height: 540 });
    const modelPoint = { x_meters: 3.25, y_meters: 2.75 };
    const stagePoint = modelToStagePoint(modelPoint, viewport);
    const roundTrip = stageToModelPoint(stagePoint, viewport);

    expect(roundTrip.x_meters).toBeCloseTo(modelPoint.x_meters, 6);
    expect(roundTrip.y_meters).toBeCloseTo(modelPoint.y_meters, 6);
  });

  it("uses active field geometry for viewport sizing and coordinate offsets", () => {
    const viewport = createFieldViewport({ width: 1000, height: 600 }, 24, {
      length_meters: 10,
      width_meters: 5,
      coordinate_offset_meters: 1,
    });
    const modelPoint = { x_meters: 2.5, y_meters: 1.5 };
    const stagePoint = modelToStagePoint(modelPoint, viewport);
    const roundTrip = stageToModelPoint(stagePoint, viewport);

    expect(viewport.width / viewport.height).toBeCloseTo(2, 6);
    expect(viewport.field.length_meters).toBe(10);
    expect(stagePoint.x).toBeCloseTo(viewport.x + 2.5 * viewport.scale, 6);
    expect(stagePoint.y).toBeCloseTo(viewport.y + 4 * viewport.scale, 6);
    expect(roundTrip.x_meters).toBeCloseTo(modelPoint.x_meters, 6);
    expect(roundTrip.y_meters).toBeCloseTo(modelPoint.y_meters, 6);
  });

  it("uses the calibrated geometry rectangle for Field images and coordinates", () => {
    const viewport = createFieldViewport({ width: 1000, height: 600 }, 24, {
      length_meters: 10,
      width_meters: 5,
      coordinate_offset_meters: 0,
    });

    expect(fieldImageStageRect(viewport)).toEqual({
      x: viewport.x,
      y: viewport.y,
      width: viewport.width,
      height: viewport.height,
    });
    expect(
      modelToStagePoint({ x_meters: 5, y_meters: -2.5 }, viewport),
    ).toEqual({
      x: viewport.x,
      y: viewport.y,
    });
  });

  it("clamps to per-axis coordinate offsets when present", () => {
    const viewport = createFieldViewport({ width: 1000, height: 600 }, 24, {
      length_meters: 10,
      width_meters: 5,
      coordinate_offset_meters: 0,
      coordinate_offset_x_meters: 1,
      coordinate_offset_y_meters: 0.5,
    });
    const modelPoint = { x_meters: 2.5, y_meters: 1.5 };
    const stagePoint = modelToStagePoint(modelPoint, viewport);
    const roundTrip = stageToModelPoint(stagePoint, viewport);

    expect(stagePoint.x).toBeCloseTo(viewport.x + 2.5 * viewport.scale, 6);
    expect(stagePoint.y).toBeCloseTo(viewport.y + 4 * viewport.scale, 6);
    expect(roundTrip.x_meters).toBeCloseTo(modelPoint.x_meters, 6);
    expect(roundTrip.y_meters).toBeCloseTo(modelPoint.y_meters, 6);
    expect(
      clampModelPoint({ x_meters: 100, y_meters: 100 }, viewport.field),
    ).toEqual({
      x_meters: 4,
      y_meters: 2,
    });
  });

  it("clamps model coordinates to field bounds without robot extents", () => {
    expect(clampModelPoint({ x_meters: -100, y_meters: -100 })).toEqual({
      x_meters: -8.27,
      y_meters: -4.035,
    });

    expect(clampModelPoint({ x_meters: 100, y_meters: 100 })).toEqual({
      x_meters: 8.27,
      y_meters: 4.035,
    });

    expect(
      clampModelPoint(
        { x_meters: 100, y_meters: 100 },
        {
          length_meters: 10,
          width_meters: 5,
          coordinate_offset_meters: 1,
        },
      ),
    ).toEqual({
      x_meters: 4,
      y_meters: 1.5,
    });
  });

  it("keeps true out-of-bounds positions outside the active Field rectangle", () => {
    const size = { width: 900, height: 540 };
    const viewport = createFieldViewport(size, 24, {
      length_meters: 4,
      width_meters: 2,
      coordinate_offset_meters: 0.25,
    });
    const stagePoint = modelToStagePoint(
      { x_meters: -5.7, y_meters: -2.5 },
      viewport,
    );
    expect(stagePoint.x).toBeGreaterThan(viewport.x + viewport.width);
    expect(stagePoint.y).toBeLessThan(viewport.y);
  });

  it("clips extreme path geometry to a render-safe canvas overscan", () => {
    expect(
      clipStagePolyline(
        [
          { x: 50, y: 50 },
          { x: Number.POSITIVE_INFINITY, y: 50 },
        ],
        { width: 100, height: 100 },
      ),
    ).toEqual([
      [
        { x: 50, y: 50 },
        { x: 196, y: 50 },
      ],
    ]);
    expect(
      clipStagePolyline(
        [
          { x: 1_000_000, y: 20 },
          { x: 2_000_000, y: 80 },
        ],
        { width: 100, height: 100 },
      ),
    ).toEqual([]);
  });

  it("projects rotation and event elements between neighboring anchors", () => {
    const elements = [
      createTranslationTarget({ x_meters: 1, y_meters: 1 }),
      createRotationTarget({ t_ratio: 0.25 }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 5,
          y_meters: 3,
        }),
      }),
      createEventTrigger({ t_ratio: 0.5 }),
      createTranslationTarget({ x_meters: 9, y_meters: 5 }),
    ];

    expect(getElementPosition(elements, 1)).toEqual({
      x_meters: 2,
      y_meters: 1.5,
    });
    expect(getElementPosition(elements, 3)).toEqual({
      x_meters: 7,
      y_meters: 4,
    });
  });

  it("keeps every renderable path element in drawing order", () => {
    const elements = [
      createTranslationTarget({ x_meters: 1, y_meters: 1 }),
      createRotationTarget({ t_ratio: 0.25 }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 5,
          y_meters: 3,
        }),
      }),
      createEventTrigger({ t_ratio: 0.5 }),
      createTranslationTarget({ x_meters: 9, y_meters: 5 }),
    ];

    expect(
      getRenderableElementPositions(elements).map(({ index }) => index),
    ).toEqual([0, 1, 2, 3, 4]);
  });

  it("maps selected ranged constraints to the highlighted path span", () => {
    const elements = [
      createTranslationTarget(),
      createRotationTarget(),
      createWaypoint(),
      createEventTrigger(),
      createTranslationTarget(),
    ];

    expect(
      pathIndexesForConstraintRange(elements, {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 2,
        end_ordinal: 2,
      }),
    ).toEqual([0, 1, 2]);
    expect(
      pathIndexesForConstraintRange(elements, {
        key: "max_velocity_deg_per_sec",
        value: 90,
        start_ordinal: 2,
        end_ordinal: 3,
      }),
    ).toEqual([1, 2]);
    expect(
      firstDomainIndexForConstraintRange(elements, {
        key: "max_velocity_meters_per_sec",
        value: 2,
        start_ordinal: 0,
        end_ordinal: 3,
      }),
    ).toBe(0);
  });

  it("projects dragged segment points back to rotation/event ratios", () => {
    const elements = [
      createTranslationTarget({ x_meters: 1, y_meters: 1 }),
      createEventTrigger({ t_ratio: 0.5 }),
      createTranslationTarget({ x_meters: 5, y_meters: 1 }),
    ];
    const segment = getNeighborAnchorPositions(elements, 1);

    expect(segment).not.toBeNull();
    if (!segment) {
      return;
    }

    expect(
      projectPointToSegmentRatio(
        { x_meters: 3, y_meters: 3 },
        segment.previous,
        segment.next,
      ),
    ).toBeCloseTo(0.5, 6);
    expect(
      interpolateSegmentPosition(segment.previous, segment.next, 0.25),
    ).toEqual({
      x_meters: 2,
      y_meters: 1,
    });
  });

  it("derives visual headings and handoff radii from path semantics", () => {
    const elements = [
      createTranslationTarget({
        x_meters: 1,
        y_meters: 1,
        intermediate_handoff_radius_meters: 0.6,
      }),
      createRotationTarget({ rotation_radians: Math.PI / 4, t_ratio: 0.25 }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 5,
          y_meters: 3,
          intermediate_handoff_radius_meters: 0.25,
        }),
        rotation_target: createRotationTarget({
          rotation_radians: Math.PI / 2,
        }),
      }),
      createEventTrigger({ t_ratio: 0.5 }),
      createTranslationTarget({ x_meters: 9, y_meters: 3 }),
    ];

    expect(getElementHeadingRadians(elements, 0)).toBeCloseTo(Math.PI, 6);
    expect(getElementHeadingRadians(elements, 1)).toBeCloseTo(Math.PI / 4, 6);
    expect(getElementHeadingRadians(elements, 2)).toBeCloseTo(Math.PI / 2, 6);
    expect(getElementHeadingRadians(elements, 3)).toBeCloseTo(Math.PI / 2, 6);
    expect(getElementHeadingRadians(elements, 4)).toBeCloseTo(Math.PI / 2, 6);
    expect(
      getElementHeadingRadians(elements, 2, new Map([[2, Math.PI]])),
    ).toBeCloseTo(Math.PI, 6);
  });

  it.each([
    {
      anchorIndex: 0,
      position: { x_meters: 1, y_meters: -3 },
      heading: (3 * Math.PI) / 4,
    },
    {
      anchorIndex: 3,
      position: { x_meters: 1, y_meters: 5 },
      heading: Math.PI,
    },
  ])(
    "keeps event headings perpendicular while anchor $anchorIndex is previewed",
    ({ anchorIndex, position, heading }) => {
      const elements = [
        createWaypoint({
          translation_target: createTranslationTarget({
            x_meters: 1,
            y_meters: 1,
          }),
          rotation_target: createRotationTarget({
            rotation_radians: Math.PI / 4,
          }),
        }),
        createRotationTarget({ t_ratio: 0.25, rotation_radians: Math.PI / 3 }),
        createEventTrigger({ t_ratio: 0.5 }),
        createTranslationTarget({ x_meters: 5, y_meters: 1 }),
      ];
      const positions = new Map([[anchorIndex, position]]);

      expect(
        getElementHeadingRadians(elements, 2, undefined, positions),
      ).toBeCloseTo(heading, 6);
      expect(getElementHeadingRadians(elements, 2)).toBeCloseTo(Math.PI / 2, 6);
      expect(
        getElementHeadingRadians(elements, 0, undefined, positions),
      ).toBeCloseTo(Math.PI / 4, 6);
      expect(
        getElementHeadingRadians(
          elements,
          1,
          new Map([[1, Math.PI]]),
          positions,
        ),
      ).toBeCloseTo(Math.PI, 6);
    },
  );

  it("keeps the anchor node exclusion ring on a pixel floor as the view zooms", () => {
    // The formula mirrors the translation node circle hit-test, so overlay
    // grabs outside the ring can never contest a node grab.
    const zoomedOut = {
      ...createFieldViewport({ width: 960, height: 540 }),
      scale: 20,
    };
    const zoomedIn = { ...zoomedOut, scale: 400 };

    expect(anchorNodeExclusionRadiusPx(zoomedOut)).toBeCloseTo(21, 6);
    expect(anchorNodeExclusionRadiusPx(zoomedIn)).toBeCloseTo(54, 6);
  });
});

describe("canvas model sync", () => {
  it("applies and reverts handoff radius plus source together", () => {
    const project = createProjectDocument({
      project_id: "handoff-radius",
      display_name: "Handoff Radius",
      path: handoffRadiusPath(),
    });
    const command = createSetHandoffRadiusCommand(
      2,
      { radiusMeters: 0.4, source: null },
      { radiusMeters: 0.75, source: "manual" },
    );

    const applied = command.apply(project.path);
    const appliedElement = applied.path_elements[2];
    expect(
      appliedElement.type === "translation"
        ? appliedElement.intermediate_handoff_radius_meters
        : null,
    ).toBeCloseTo(0.75, 9);
    expect(getHandoffRadiusSource(appliedElement)).toBe("manual");

    const reverted = command.revert(applied);
    const revertedElement = reverted.path_elements[2];
    expect(
      revertedElement.type === "translation"
        ? revertedElement.intermediate_handoff_radius_meters
        : null,
    ).toBeCloseTo(0.4, 9);
    expect(getHandoffRadiusSource(revertedElement)).toBeNull();
  });

  it("writes handoff radii through to waypoint translation targets", () => {
    const project = createProjectDocument({
      project_id: "handoff-radius",
      display_name: "Handoff Radius",
      path: handoffRadiusPath(),
    });
    const updated = updatePathElementHandoffRadius(project.path, 3, {
      radiusMeters: 0.3,
      source: "auto",
    });
    const element = updated.path_elements[3];
    expect(
      element.type === "waypoint"
        ? element.translation_target.intermediate_handoff_radius_meters
        : null,
    ).toBeCloseTo(0.3, 9);
    expect(getHandoffRadiusSource(element)).toBe("auto");
  });

  it("applies and reverts multiple handoff radii as one command", () => {
    const project = createProjectDocument({
      project_id: "handoff-radii",
      display_name: "Handoff Radii",
      path: handoffRadiusPath(),
    });
    const command = createSetHandoffRadiiCommand([
      {
        index: 2,
        previous: { radiusMeters: 0.4, source: null },
        next: { radiusMeters: 0.65, source: "manual" },
      },
      {
        index: 3,
        previous: { radiusMeters: null, source: null },
        next: { radiusMeters: null, source: null },
      },
    ]);

    const applied = command.apply(project.path);
    expect(getHandoffRadiusSource(applied.path_elements[2])).toBe("manual");
    expect(getHandoffRadiusSource(applied.path_elements[3])).toBeNull();

    const reverted = command.revert(applied);
    expect(getHandoffRadiusSource(reverted.path_elements[2])).toBeNull();
    expect(getHandoffRadiusSource(reverted.path_elements[3])).toBeNull();
  });

  it("rejects handoff radius writes on elements without one", () => {
    const project = createProjectDocument({
      project_id: "handoff-radius",
      display_name: "Handoff Radius",
      path: handoffRadiusPath(),
    });
    expect(() =>
      updatePathElementHandoffRadius(project.path, 1, {
        radiusMeters: 0.2,
        source: null,
      }),
    ).toThrow(/does not carry a handoff radius/);
  });
});

const handoffRadiusPath = () =>
  createPathModel({
    path_elements: [
      createTranslationTarget({ x_meters: 1, y_meters: 1 }),
      createRotationTarget({ t_ratio: 0.5 }),
      createTranslationTarget({
        x_meters: 5,
        y_meters: 1,
        intermediate_handoff_radius_meters: 0.4,
      }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 5,
          y_meters: 5,
        }),
      }),
    ],
  });
