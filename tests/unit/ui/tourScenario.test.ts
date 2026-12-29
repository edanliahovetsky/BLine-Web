import { describe, expect, it } from "vitest";
import {
  createPathModel,
  isEventTrigger,
  isWaypoint,
} from "../../../src/core/model/path";
import { simulatePathWithTrace } from "../../../src/core/sim";
import { simulationEventMoments } from "../../../src/canvas/simulationEventPulse";
import { firstHandoff } from "../../../src/ui/tours/handoffTrace";
import {
  clearance,
  createMissionPath,
  demonstrationPaths,
  practiceConfig,
  segmentClearsStructure,
  waypoint,
  withinField,
} from "../../../src/ui/tours/tourScenario";

describe("lesson practice scenario", () => {
  it("provides a complete pickup and delivery route with repairable defects", () => {
    const correct = createMissionPath();
    const broken = createMissionPath(true);
    const config = practiceConfig();
    expect(correct.path_elements).toHaveLength(7);
    expect(
      correct.path_elements
        .filter(isEventTrigger)
        .map((event) => event.lib_key),
    ).toEqual(["startIntake", "prepareDelivery"]);
    expect(withinField(correct, config)).toBe(true);
    expect(clearance(correct, config)).toBe(true);
    expect(clearance(correct, config, true)).toBe(true);
    expect(withinField(broken, config)).toBe(false);
    expect(broken.path_elements.filter(isEventTrigger)[0].lib_key).toBe("");
    const endpoint = broken.path_elements.at(-1)!;
    expect(isWaypoint(endpoint) && endpoint.translation_target.y_meters).toBe(
      4.75,
    );
  });

  it("checks bumper clearance along whole segments, including between samples", () => {
    expect(
      segmentClearsStructure(
        { x_meters: 1, y_meters: 1.5 },
        { x_meters: -5, y_meters: 1.5 },
        0,
      ),
    ).toBe(false);
    expect(
      segmentClearsStructure(
        { x_meters: 1, y_meters: 0.1 },
        { x_meters: -5, y_meters: 0.1 },
        0,
      ),
    ).toBe(true);
    expect(
      segmentClearsStructure(
        { x_meters: 1, y_meters: 0.1 },
        { x_meters: -5, y_meters: 0.1 },
        0.6,
      ),
    ).toBe(false);
    const path = createPathModel({
      path_elements: [waypoint(1, 0.1), waypoint(-5, 0.1)],
    });
    expect(clearance(path, practiceConfig())).toBe(false);
  });

  it("uses real simulation for visibly different radius and speed demonstrations", () => {
    const config = practiceConfig();
    const radii = demonstrationPaths("handoff");
    const small = simulatePathWithTrace(radii.before, config);
    const large = simulatePathWithTrace(radii.after, config);
    expect(clearance(radii.before, config, true)).toBe(true);
    expect(small.trail_points).not.toEqual(large.trail_points);
    const speed = demonstrationPaths("speed");
    const fast = simulatePathWithTrace(speed.before, config);
    const slow = simulatePathWithTrace(speed.after, config);
    expect(slow.total_time_s).toBeGreaterThan(fast.total_time_s);
  });
  it("changes event time through speed while preserving geometric trigger position", () => {
    const { before, after } = demonstrationPaths("events");
    const config = practiceConfig();
    const early = simulationEventMoments(
      before,
      simulatePathWithTrace(before, config).trace,
    )[0];
    const later = simulationEventMoments(
      after,
      simulatePathWithTrace(after, config).trace,
    )[0];
    expect(early.key).toBe("startIntake");
    expect(later.key).toBe(early.key);
    expect(later.distance).toBeCloseTo(early.distance);
    expect(later.time).toBeGreaterThan(early.time + 0.5);
  });
  it("isolates handoff radius from speed and geometry in the controlled comparison", () => {
    const { before, after } = demonstrationPaths("handoff");
    expect(before.ranged_constraints).toEqual(after.ranged_constraints);
    expect(before.constraints).toEqual(after.constraints);
    expect(before.constraints.max_velocity_meters_per_sec).toBe(1);
    const small = firstHandoff(
      simulatePathWithTrace(before, practiceConfig()).trace,
    )!;
    const large = firstHandoff(
      simulatePathWithTrace(after, practiceConfig()).trace,
    )!;
    expect(large.time).toBeLessThan(small.time - 1);
    expect(Math.hypot(small.x + 1.8, small.y + 2.3)).toBeLessThanOrEqual(0.25);
    expect(Math.hypot(large.x + 1.8, large.y + 2.3)).toBeGreaterThan(1.45);
    expect(Math.hypot(large.x + 1.8, large.y + 2.3)).toBeLessThanOrEqual(1.5);
    expect(clearance(after, practiceConfig(), true)).toBe(false);
  });
});
