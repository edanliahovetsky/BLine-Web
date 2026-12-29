import { describe, expect, it } from "vitest";
import {
  evaluateRotationFeasibility,
  reachableAngularVelocities,
} from "../../../../src/core/sim/rotationFeasibility";
import {
  createPathModel,
  createRotationTarget,
  createTranslationTarget,
  createWaypoint,
} from "../../../../src/core/model/path";
import type { SimulationTraceSample } from "../../../../src/core/sim";

describe("angular reachability", () => {
  it("matches the analytical triangular and trapezoidal rest-to-rest times", () => {
    // 180 degrees: accelerate for .5 s, cruise 1.5 s, brake .5 s.
    expect(
      reachableAngularVelocities(180, 2.5, [0, 0], 90, 180, true),
    ).not.toBeNull();
    expect(
      reachableAngularVelocities(180, 2.499, [0, 0], 90, 180, true),
    ).toBeNull();
    // 45 degrees: triangular, .5 s accelerating and .5 s braking.
    expect(
      reachableAngularVelocities(45, 1, [0, 0], 90, 180, true),
    ).not.toBeNull();
    expect(
      reachableAngularVelocities(45, 0.999, [0, 0], 90, 180, true),
    ).toBeNull();
  });

  it("carries angular velocity across same-direction targets without a forced stop", () => {
    const middle = reachableAngularVelocities(90, 1.25, [0, 0], 90, 180, false);
    expect(middle).not.toBeNull();
    expect(
      reachableAngularVelocities(90, 1.25, middle!, 90, 180, true),
    ).not.toBeNull();
    expect(
      reachableAngularVelocities(90, 1.25, [0, 0], 90, 180, true),
    ).toBeNull();
  });

  it("does not invent instantaneous braking or a reversal within a turn", () => {
    expect(
      reachableAngularVelocities(1, 1, [90, 90], 90, 180, true),
    ).toBeNull();
    expect(
      reachableAngularVelocities(45, 1, [-90, -90], 90, 180, false),
    ).toBeNull();
  });
});

describe("rotation feasibility along a translation trace", () => {
  const config = {
    default_max_velocity_deg_per_sec: 90,
    default_max_acceleration_deg_per_sec2: 180,
  };
  const path = createPathModel({
    path_elements: [
      createTranslationTarget({ x_meters: 0, y_meters: 0 }),
      createRotationTarget({
        t_ratio: 0.5,
        rotation_radians: Math.PI,
        profiled_rotation: false,
      }),
      createTranslationTarget({ x_meters: 4, y_meters: 0 }),
    ],
  });

  it("uses available time and limits, independently of preview tracking error", () => {
    const result = evaluateRotationFeasibility(path, config, [
      sample(0, 0),
      sample(2.5, 2),
      sample(3, 4),
    ]);
    expect(result[0]?.passed).toBe(true);
    expect(result[0]?.requiredTimeS).toBeCloseTo(2.5, 6);
    expect(
      evaluateRotationFeasibility(path, config, [
        sample(0, 0),
        sample(2, 2),
        sample(3, 4),
      ])[0]?.passed,
    ).toBe(false);
  });

  it("honors ranged angular limits", () => {
    const limited = {
      ...path,
      ranged_constraints: [
        {
          key: "max_velocity_deg_per_sec" as const,
          value: 45,
          start_ordinal: 1,
          end_ordinal: 1,
        },
      ],
    };
    const result = evaluateRotationFeasibility(limited, config, [
      sample(0, 0),
      sample(2.5, 2),
      sample(3, 4),
    ]);
    expect(result[0]?.passed).toBe(false);
    expect(result[0]?.requiredTimeS).toBeCloseTo(4.25, 6);
  });

  it("does not count time after a handoff has retired the target", () => {
    const late = createPathModel({
      path_elements: [
        createTranslationTarget(),
        createRotationTarget({ t_ratio: 1, rotation_radians: Math.PI }),
        createTranslationTarget({ x_meters: 4 }),
        createTranslationTarget({ x_meters: 8 }),
      ],
    });
    const result = evaluateRotationFeasibility(late, config, [
      sample(0, 0),
      sample(2, 3.5),
      { ...sample(2.02, 4.2), segment_index: 1 },
      sample(5, 8),
    ]);
    expect(result[0]?.deadlineS).toBe(2);
    expect(result[0]?.passed).toBe(false);
  });

  it("reports conflicting co-located and unreached targets", () => {
    const conflicting = {
      ...path,
      path_elements: [
        path.path_elements[0]!,
        createRotationTarget({ t_ratio: 0.5, rotation_radians: 0 }),
        path.path_elements[1]!,
        path.path_elements[2]!,
      ],
    };
    expect(
      evaluateRotationFeasibility(conflicting, config, [
        sample(0, 0),
        sample(5, 4),
      ])[1]?.reason,
    ).toBe("conflicting-targets");
    expect(
      evaluateRotationFeasibility(path, config, [sample(0, 0), sample(1, 1)])[0]
        ?.reason,
    ).toBe("unreached");
  });
});

describe("a final turn that is still going on arrival", () => {
  const config = {
    default_max_velocity_deg_per_sec: 90,
    default_max_acceleration_deg_per_sec2: 180,
  };
  const halfTurn = createWaypoint({
    translation_target: createTranslationTarget({ x_meters: 4 }),
    rotation_target: createRotationTarget({ rotation_radians: Math.PI }),
  });
  const stopping = createPathModel({
    path_elements: [createTranslationTarget(), halfTurn],
  });
  const arrivesAfterOneSecond = [sample(0, 0), sample(1, 4)];

  it("may finish in place, and reports how long that takes", () => {
    const [turn] = evaluateRotationFeasibility(
      stopping,
      config,
      arrivesAfterOneSecond,
    );
    expect(turn).toMatchObject({ passed: true, reason: "reachable" });
    expect(turn?.turnAfterArrivalS).toBeCloseTo(1.5, 6);
    expect(
      evaluateRotationFeasibility(stopping, config, [
        sample(0, 0),
        sample(3, 4),
      ])[0],
    ).toMatchObject({ passed: true, turnAfterArrivalS: 0 });
  });

  it("has to be done on arrival when the path ends while moving", () => {
    const pathWide = {
      ...stopping,
      constraints: { ...stopping.constraints, min_velocity_meters_per_sec: 1 },
    };
    const lastLegOnly = {
      ...stopping,
      ranged_constraints: [
        {
          key: "min_velocity_meters_per_sec" as const,
          value: 1,
          start_ordinal: 2,
          end_ordinal: 2,
        },
      ],
    };
    for (const rolling of [pathWide, lastLegOnly])
      expect(
        evaluateRotationFeasibility(rolling, config, arrivesAfterOneSecond)[0],
      ).toMatchObject({
        passed: false,
        reason: "insufficient-time",
        turnAfterArrivalS: 0,
      });
  });

  it("does not excuse a turn placed before the end of the path", () => {
    const partWay = createPathModel({
      path_elements: [
        createTranslationTarget(),
        createRotationTarget({ t_ratio: 0.8, rotation_radians: Math.PI }),
        createTranslationTarget({ x_meters: 4 }),
      ],
    });
    const waypointThenPoint = createPathModel({
      path_elements: [
        createTranslationTarget(),
        halfTurn,
        createTranslationTarget({ x_meters: 8 }),
      ],
    });
    const thenAnotherHeading = {
      ...partWay,
      path_elements: [...partWay.path_elements.slice(0, 2), halfTurn],
    };
    for (const path of [partWay, waypointThenPoint, thenAnotherHeading])
      expect(
        evaluateRotationFeasibility(path, config, [
          sample(0, 0),
          sample(1, 4),
          { ...sample(2, 8), segment_index: 1 },
        ])[0],
      ).toMatchObject({
        passed: false,
        reason: "insufficient-time",
        turnAfterArrivalS: 0,
      });
  });
});

function sample(time: number, distance: number): SimulationTraceSample {
  return {
    time_s: time,
    global_s_m: distance,
    x_m: distance,
    y_m: 0,
    theta_rad: 0,
    segment_index: 0,
    target_anchor_ordinal_1b: 2,
    segment_s_m: distance,
    vx_mps: 0,
    vy_mps: 0,
    speed_mps: 0,
    omega_radps: 0,
    ax_mps2: 0,
    ay_mps2: 0,
    acceleration_mps2: 0,
    snapped_position: false,
    snapped_rotation: false,
  };
}

it("keeps profiled endpoint reachability independent of intermediate tracking error", () => {
  const path = createPathModel({
    path_elements: [
      createTranslationTarget(),
      createRotationTarget({
        t_ratio: 0.5,
        rotation_radians: Math.PI,
        profiled_rotation: true,
      }),
      createTranslationTarget({ x_meters: 4 }),
    ],
  });
  const trace = Array.from({ length: 251 }, (_, i) =>
    sample(i * 0.01, i * 0.008),
  );
  expect(
    evaluateRotationFeasibility(
      path,
      {
        default_max_velocity_deg_per_sec: 90,
        default_max_acceleration_deg_per_sec2: 180,
      },
      trace,
    )[0],
  ).toMatchObject({ passed: true, reason: "reachable" });
  expect(
    (path.path_elements[1] as { profiled_rotation: boolean }).profiled_rotation,
  ).toBe(true);
});
