import { refreshAutoVelocityConstraints } from "../../../src/core/constraints/autoVelocityApply";
import { evaluateRotationFeasibility } from "../../../src/core/sim/rotationFeasibility";
import { simulatePathWithTrace } from "../../../src/core/sim";
import { describe, expect, it } from "vitest";
import { autoHandoffRadiusObjectiveCost } from "../../../src/core/constraints/autoHandoffRadiusObjective";
import { autoVelocityTieBreakCost } from "../../../src/core/constraints/autoVelocityObjective";
import {
  solveJointAutoConstraints,
  generateAutoVelocityProfile,
} from "../../../src/core/constraints/autoVelocityConstraints";
import {
  createPathModel,
  createRotationTarget,
  createTranslationTarget,
  createWaypoint,
  type PathModel,
} from "../../../src/core/model/path";

const config = {
  default_max_velocity_meters_per_sec: 4,
  default_max_acceleration_meters_per_sec2: 8,
  default_max_velocity_deg_per_sec: 90,
  default_max_acceleration_deg_per_sec2: 180,
};
const options = { velocitySafetyFactor: 1, accelerationSafetyFactor: 1 };
function pathOf() {
  return createPathModel({
    path_elements: [
      createTranslationTarget({ x_meters: 0 }),
      createRotationTarget({
        t_ratio: 0.5,
        rotation_radians: Math.PI,
        profiled_rotation: false,
      }),
      createTranslationTarget({ x_meters: 4 }),
    ],
  });
}

describe("rotation-aware automatic constraints", () => {
  it("satisfies an analytical turn without the preview controller's lag budget", () => {
    const result = solveJointAutoConstraints(pathOf(), config, options);
    expect(result.status).toBe("valid");
    expect(
      result.profile.diagnostics.rotationFeasibility?.every(
        (target) => target.passed,
      ),
    ).toBe(true);
    expect(result.stats.stabilityValidationPassed).toBe(true);
    // A whole-leg cap must give the first 2 m at least 2.5 s. The rest of the
    // 4 m leg uses that same cap; no claim of per-sample speed optimization.
    expect(result.profile.diagnostics.totalTimeS).toBeGreaterThan(4.7);
    expect(result.profile.diagnostics.totalTimeS).toBeLessThan(5.3);
  });
  it("also gates cap refreshes while preserving authored values", () => {
    const path = pathOf();
    const snapshot = structuredClone(path);
    const profile = generateAutoVelocityProfile(path, config, options);
    expect(
      profile.diagnostics.rotationFeasibility?.every((target) => target.passed),
    ).toBe(true);
    expect(path).toEqual(snapshot);
    const pinned = {
      ...path,
      ranged_constraints: [
        {
          key: "max_velocity_meters_per_sec" as const,
          value: 4,
          start_ordinal: 2,
          end_ordinal: 2,
        },
      ],
    };
    const result = solveJointAutoConstraints(pinned, config, options);
    expect(result.status).toBe("best-effort");
    expect(
      result.profile.segmentCaps.find((cap) => cap.targetOrdinal === 2)?.value,
    ).toBe(4);
    expect(result.path.ranged_constraints).toEqual(pinned.ranged_constraints);
  });
});

// Exhaustive oracle enumeration shares CI workers with the large acceptance
// corpus; allow that validation workload to finish independently of solve timing.
it("matches an independent two-waypoint cap lattice and preserves manual radii", () => {
  const path = createPathModel({
    path_elements: [
      createTranslationTarget(),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 4,
          intermediate_handoff_radius_meters: 0.45,
        }),
        rotation_target: createRotationTarget({
          rotation_radians: Math.PI / 2,
          profiled_rotation: false,
        }),
      }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 4,
          y_meters: 4,
        }),
        rotation_target: createRotationTarget({
          rotation_radians: Math.PI,
          profiled_rotation: false,
        }),
      }),
    ],
  });
  const result = solveJointAutoConstraints(path, config, options);
  expect(result.status).toBe("valid");
  expect(result.path.path_elements.slice(1)).toEqual(
    path.path_elements.slice(1),
  );
  expect(result.profile.diagnostics.totalTimeS).toBeLessThan(4.2);
  // Independent oracle: both 90 degree unprofiled turns need 1.5 s from rest.
  // Check actual translation arrival, with no dependency on the new angular
  // evaluator or on the preview controller's heading error.
  let oracleCost = Infinity;
  for (let first = 0.8; first <= 3.6; first += 0.1) {
    for (let second = 0.8; second <= 3.6; second += 0.1) {
      const candidate = {
        ...path,
        ranged_constraints: [first, second].map((value, i) => ({
          key: "max_velocity_meters_per_sec" as const,
          value,
          start_ordinal: i + 2,
          end_ordinal: i + 2,
        })),
      };
      const trace = simulatePathWithTrace(candidate, config, {
        dt_s: 0.005,
      }).trace;
      const transition = trace.findIndex(
        (sample) => sample.segment_index === 1,
      );
      const handoff = trace[transition - 1]?.time_s ?? 0;
      const arrival = trace.find(
        (sample) =>
          sample.segment_index === 1 &&
          Math.hypot(sample.x_m - 4, sample.y_m - 4) < 0.001,
      )?.time_s;
      // This manual-radius fixture is slow enough that the simple corridor
      // gate independently rules out candidates that cut or overshoot the bend.
      const safe = trace.every(
        (sample) =>
          Math.min(Math.abs(sample.y_m), Math.abs(sample.x_m - 4)) <= 0.2 &&
          sample.x_m <= 4.2,
      );
      if (
        arrival !== undefined &&
        safe &&
        handoff >= 1.5 &&
        arrival - handoff >= 1.5
      ) {
        // All radii are manual, above the robustness floor, and at right
        // angles. The public handoff and cap terms are the full translation
        // objective here. Score pinned policies independently of the search.
        const profile = generateAutoVelocityProfile(
          {
            ...candidate,
            path_elements: candidate.path_elements.map((element) =>
              element.type === "waypoint"
                ? element.translation_target
                : element,
            ),
          },
          config,
          options,
        );
        const handoffRatios = profile.diagnostics.handoffs.flatMap(
          (handoff) => [
            handoff.combinedErrorMeters / handoff.toleranceMeters,
            handoff.postHandoffPeakErrorMeters /
              handoff.postHandoffToleranceMeters,
            handoff.overshootErrorMeters / handoff.overshootToleranceMeters,
            handoff.corridorDeviationMeters / handoff.corridorToleranceMeters,
          ],
        );
        const score =
          autoHandoffRadiusObjectiveCost(profile) +
          autoVelocityTieBreakCost({
            reachedEndRatio: 1,
            handoffRatios,
            totalTimeS: profile.diagnostics.totalTimeS,
            capsByOrdinal: new Map(
              profile.segmentCaps
                .filter((cap) => cap.targetOrdinal > 1)
                .map((cap) => [cap.targetOrdinal, cap.value]),
            ),
          });
        oracleCost = Math.min(oracleCost, score);
      }
    }
  }
  expect(oracleCost).toBeLessThan(Infinity);
  expect(result.stats.objectiveCost).toBeLessThanOrEqual(
    oracleCost + 0.05 * Math.abs(oracleCost),
  );
}, 180_000);

it("uses the same translation score for a pinned policy with feasible rotation", () => {
  const translations = [
    createTranslationTarget(),
    createTranslationTarget({
      x_meters: 4,
      intermediate_handoff_radius_meters: 0.45,
    }),
    createTranslationTarget({ x_meters: 4, y_meters: 4 }),
  ];
  const path = createPathModel({
    path_elements: translations,
    ranged_constraints: [1, 2, 3].map((ordinal) => ({
      key: "max_velocity_meters_per_sec",
      value: 2,
      start_ordinal: ordinal,
      end_ordinal: ordinal,
    })),
  });
  const translated = solveJointAutoConstraints(path, config, options);
  const rotated = solveJointAutoConstraints(
    {
      ...path,
      path_elements: translations.map((target, index) =>
        index === 1
          ? createWaypoint({
              translation_target: target,
              rotation_target: createRotationTarget({
                rotation_radians: Math.PI / 8,
              }),
            })
          : target,
      ),
    },
    config,
    options,
  );
  expect(translated.status).toBe("valid");
  expect(rotated.status).toBe("valid");
  expect(rotated.stats.objectiveCost).toBeCloseTo(
    translated.stats.objectiveCost,
    6,
  );
});

it("validates merged saved caps at all three timesteps", () => {
  const path = createPathModel({
    path_elements: [
      createTranslationTarget(),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 4,
          intermediate_handoff_radius_meters: 0.45,
        }),
        rotation_target: createRotationTarget({
          rotation_radians: Math.PI / 2,
          profiled_rotation: false,
        }),
      }),
      createWaypoint({
        translation_target: createTranslationTarget({
          x_meters: 4,
          y_meters: 4,
        }),
        rotation_target: createRotationTarget({
          rotation_radians: Math.PI,
          profiled_rotation: false,
        }),
      }),
    ],
  });
  const saved = refreshAutoVelocityConstraints(path, config, {
    whenPresentOnly: false,
    settings: {
      velocitySafetyFactor: 1,
      accelerationSafetyFactor: 1,
      mergeToleranceMps: 0.2,
    },
  });
  for (const dt of [0.02, 0.01, 0.005]) {
    const trace = simulatePathWithTrace(saved, config, { dt_s: dt }).trace;
    expect(
      evaluateRotationFeasibility(saved, config, trace).every(
        (target) => target.passed,
      ),
    ).toBe(true);
    const arrival = trace.find(
      (sample) =>
        sample.segment_index === 1 &&
        Math.hypot(sample.x_m - 4, sample.y_m - 4) < 0.001,
    );
    expect(arrival?.time_s).toBeLessThan(4.2);
  }
});

it("keeps an achievable profiled heading fast and reports impossible manual timing", () => {
  const path = createPathModel({
    path_elements: [
      createTranslationTarget(),
      createRotationTarget({
        t_ratio: 1,
        rotation_radians: Math.PI / 6,
        profiled_rotation: true,
      }),
      createTranslationTarget({ x_meters: 4 }),
    ],
  });
  const result = solveJointAutoConstraints(path, config, options);
  expect(result.status).toBe("valid");
  expect(result.profile.diagnostics.totalTimeS).toBeLessThan(2);
  const pinned = {
    ...pathOf(),
    ranged_constraints: [
      {
        key: "max_velocity_meters_per_sec" as const,
        value: 4,
        start_ordinal: 2,
        end_ordinal: 2,
      },
    ],
  };
  const impossible = solveJointAutoConstraints(pinned, config, {
    ...options,
    velocitySafetyFactor: 0.5,
  });
  expect(impossible.status).toBe("best-effort");
  expect(
    impossible.profile.segmentCaps.find((cap) => cap.targetOrdinal === 2)
      ?.value,
  ).toBe(4);
  expect(impossible.path.ranged_constraints).toEqual(pinned.ranged_constraints);
  expect(
    impossible.profile.diagnostics.rotationFeasibility?.[0]?.availableTimeS,
  ).toBeLessThan(1);
});

describe("a late final turn", () => {
  const lateTurnPath = (
    ratio: number,
    ending: "stops" | "rolls" | "continues",
  ) => {
    const path = createPathModel({
      path_elements: [
        createWaypoint({ rotation_target: createRotationTarget() }),
        createRotationTarget({ t_ratio: ratio }),
        createWaypoint({
          translation_target: createTranslationTarget({ x_meters: 4 }),
          rotation_target: createRotationTarget({ rotation_radians: Math.PI }),
        }),
        ...(ending === "continues"
          ? [createTranslationTarget({ x_meters: 8 })]
          : []),
      ],
    });
    return ending === "rolls"
      ? {
          ...path,
          ranged_constraints: [
            {
              key: "min_velocity_meters_per_sec" as const,
              value: 0.1,
              start_ordinal: 2,
              end_ordinal: 2,
            },
          ],
        }
      : path;
  };
  const solve = (path: ReturnType<typeof lateTurnPath>) => {
    const generated = refreshAutoVelocityConstraints(path, config, {
      whenPresentOnly: false,
    });
    const simulation = simulatePathWithTrace(generated, config);
    return {
      totalTimeS: simulation.total_time_s,
      endTheta: simulation.trace.at(-1)!.theta_rad,
      turns: evaluateRotationFeasibility(generated, config, simulation.trace),
    };
  };

  it("does not slow the leg down when the path stops there", () => {
    for (const ratio of [0.5, 0.8, 0.98]) {
      const { totalTimeS, endTheta, turns } = solve(
        lateTurnPath(ratio, "stops"),
      );
      expect(totalTimeS).toBeLessThanOrEqual(
        simulatePathWithTrace(lateTurnPath(ratio, "stops"), config)
          .total_time_s + 0.05,
      );
      expect(Math.abs(endTheta)).toBeCloseTo(Math.PI, 2);
      expect(turns.at(-1)!.turnAfterArrivalS).toBeGreaterThan(0);
    }
  });

  it("still fits the turn in before the end of a path that ends while moving", () => {
    const { turns } = solve(lateTurnPath(0.5, "rolls"));
    expect(turns.at(-1)).toMatchObject({ passed: true, turnAfterArrivalS: 0 });
    expect(turns.at(-1)!.availableTimeS).toBeGreaterThanOrEqual(2.49);
  });

  it("still reaches a turn where it was placed when the path continues", () => {
    const { turns } = solve(lateTurnPath(0.5, "continues"));
    expect(turns.at(-1)).toMatchObject({ passed: true, turnAfterArrivalS: 0 });
    expect(turns.at(-1)!.availableTimeS).toBeGreaterThanOrEqual(2.49);
  });

  const halfTurn = (lengthMeters: number) =>
    createPathModel({
      path_elements: [
        createWaypoint({ rotation_target: createRotationTarget() }),
        createWaypoint({
          translation_target: createTranslationTarget({
            x_meters: lengthMeters,
          }),
          rotation_target: createRotationTarget({ rotation_radians: Math.PI }),
        }),
      ],
    });
  const robot = (maxOmegaDeg: number, maxAlphaDeg: number) => ({
    default_max_velocity_meters_per_sec: 4,
    default_max_acceleration_meters_per_sec2: 8,
    default_max_velocity_deg_per_sec: maxOmegaDeg,
    default_max_acceleration_deg_per_sec2: maxAlphaDeg,
  });
  const run = (path: PathModel, robotConfig: ReturnType<typeof robot>) => {
    const generated = refreshAutoVelocityConstraints(path, robotConfig, {
      whenPresentOnly: false,
    });
    return {
      generated,
      simulation: simulatePathWithTrace(generated, robotConfig),
    };
  };

  it.each([
    [1, 540, 90],
    [4, 90, 180],
    [2, 180, 10],
    [2, 180, 20],
    [2, 180, 40],
    [2, 180, 70],
  ])(
    "takes no longer than driving a %s m leg flat out at %s°/s and %s°/s²",
    (lengthMeters, maxOmegaDeg, maxAlphaDeg) => {
      const robotConfig = robot(maxOmegaDeg, maxAlphaDeg);
      const path = halfTurn(lengthMeters);
      const flatOut = simulatePathWithTrace(path, robotConfig);
      const { simulation } = run(path, robotConfig);
      expect(simulation.completed).toBe(true);
      expect(Math.abs(simulation.trace.at(-1)!.theta_rad)).toBeCloseTo(
        Math.PI,
        6,
      );
      expect(simulation.total_time_s).toBeLessThanOrEqual(
        flatOut.total_time_s + 0.05,
      );
    },
  );

  it.each([
    [4.5, 12, 720, 1500, 1.9],
    [3.5, 4, 270, 400, 3.42],
  ])(
    "keeps a faster corner that has the turn done on arrival (%s m/s robot)",
    (maxSpeed, maxAcceleration, maxOmegaDeg, maxAlphaDeg, previousTimeS) => {
      const corner = createPathModel({
        path_elements: [
          [0, 0, 0],
          [2, 0, Math.PI / 2],
          [3, 1.5, -Math.PI / 2],
        ].map(([x_meters, y_meters, rotation_radians]) =>
          createWaypoint({
            translation_target: createTranslationTarget({ x_meters, y_meters }),
            rotation_target: createRotationTarget({ rotation_radians }),
          }),
        ),
      });
      const { simulation } = run(corner, {
        default_max_velocity_meters_per_sec: maxSpeed,
        default_max_acceleration_meters_per_sec2: maxAcceleration,
        default_max_velocity_deg_per_sec: maxOmegaDeg,
        default_max_acceleration_deg_per_sec2: maxAlphaDeg,
      });
      expect(simulation.total_time_s).toBeLessThanOrEqual(previousTimeS + 0.02);
    },
  );

  it("keeps the faster limits when a manual last-leg limit makes the turn late", () => {
    const waypoint = (
      x_meters: number,
      y_meters: number,
      rotation_radians: number,
    ) =>
      createWaypoint({
        translation_target: createTranslationTarget({ x_meters, y_meters }),
        rotation_target: createRotationTarget({ rotation_radians }),
      });
    const path = createPathModel({
      path_elements: [
        waypoint(0, 0, 0),
        waypoint(2, -1.5, -1.5),
        waypoint(4, -0.5, 0.8),
        createRotationTarget({ t_ratio: 0.9 }),
        waypoint(5, 1, 2.5),
      ],
      ranged_constraints: [
        {
          key: "max_velocity_meters_per_sec",
          value: 2,
          start_ordinal: 4,
          end_ordinal: 4,
        },
      ],
    });
    const slowTurning = {
      default_max_velocity_meters_per_sec: 4.5,
      default_max_acceleration_meters_per_sec2: 12,
      default_max_velocity_deg_per_sec: 180,
      default_max_acceleration_deg_per_sec2: 360,
    };
    expect(run(path, slowTurning).simulation.total_time_s).toBeLessThan(6.25);
    expect(
      generateAutoVelocityProfile(path, slowTurning).diagnostics
        .rotationFeasibility,
    ).toSatisfy((turns: { passed: boolean }[]) =>
      turns.every((turn) => turn.passed),
    );
  });

  it("treats a repeated final heading as one turn", () => {
    const end = halfTurn(4).path_elements[1]!;
    const start = halfTurn(4).path_elements[0]!;
    const once = run(halfTurn(4), robot(90, 180)).simulation.total_time_s;
    for (const path_elements of [
      [
        start,
        createRotationTarget({ t_ratio: 1, rotation_radians: Math.PI }),
        end,
      ],
      [start, end, structuredClone(end)],
    ])
      expect(
        run(createPathModel({ path_elements }), robot(90, 180)).simulation
          .total_time_s,
      ).toBeCloseTo(once, 2);
  });

  it("does not crawl an earlier leg because a middle turn is impossible", () => {
    const path = createPathModel({
      path_elements: [
        createWaypoint({ rotation_target: createRotationTarget() }),
        createWaypoint({
          translation_target: createTranslationTarget({ x_meters: 2 }),
          rotation_target: createRotationTarget({
            rotation_radians: Math.PI / 2,
          }),
        }),
        createRotationTarget({ t_ratio: 0.6, rotation_radians: -Math.PI / 2 }),
        createWaypoint({
          translation_target: createTranslationTarget({
            x_meters: 4,
            y_meters: 1,
          }),
          rotation_target: createRotationTarget({
            rotation_radians: Math.PI / 2,
          }),
        }),
      ],
      ranged_constraints: [
        {
          key: "max_velocity_meters_per_sec",
          value: 2,
          start_ordinal: 3,
          end_ordinal: 3,
        },
      ],
    });
    const { generated, simulation } = run(path, robot(180, 360));
    expect(
      generated.ranged_constraints.find(
        ({ source, end_ordinal }) =>
          source === "auto_velocity" && end_ordinal === 2,
      )?.value,
    ).toBeCloseTo(0.15, 2);
    expect(simulation.total_time_s).toBeLessThan(15.6);
  });
});
