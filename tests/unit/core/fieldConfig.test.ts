import { describe, expect, it } from "vitest";
import {
  clampPointToFieldCoordinates,
  coordinateEditBounds,
  fieldCoordinateBounds,
  fieldCoordinateOffsetMaximumMeters,
  isPointWithinFieldCoordinates,
  movePointWithinFieldCoordinates,
  normalizeFieldCoordinateGeometry,
  type FieldGeometry,
} from "../../../src/core/field/fieldConfig";

const asymmetricField: FieldGeometry = {
  length_meters: 10,
  width_meters: 6,
  coordinate_offset_meters: 0,
  coordinate_offset_x_meters: 1,
  coordinate_offset_y_meters: 0.5,
};

describe("field coordinate bounds", () => {
  it("derives the effective coordinate domain from per-axis offsets", () => {
    expect(fieldCoordinateBounds(asymmetricField)).toEqual({
      minX: -4,
      maxX: 4,
      minY: -2.5,
      maxY: 2.5,
    });
    expect(
      isPointWithinFieldCoordinates(
        { x_meters: 4, y_meters: -2.5 },
        asymmetricField,
      ),
    ).toBe(true);
    expect(
      isPointWithinFieldCoordinates(
        { x_meters: 4.01, y_meters: -2.5 },
        asymmetricField,
      ),
    ).toBe(false);
    expect(
      isPointWithinFieldCoordinates(
        { x_meters: Number.NaN, y_meters: 2 },
        asymmetricField,
      ),
    ).toBe(false);
  });

  it("clamps points without discarding their other properties", () => {
    expect(
      clampPointToFieldCoordinates(
        { x_meters: 9, y_meters: -3, label: "retained" },
        asymmetricField,
      ),
    ).toEqual({ x_meters: 4, y_meters: -2.5, label: "retained" });
  });

  it("lets an existing overflow recover without increasing or crossing it", () => {
    expect(coordinateEditBounds(5, 8)).toEqual({ min: -4, max: 5 });

    expect(coordinateEditBounds(-5, 8)).toEqual({ min: -5, max: 4 });

    expect(coordinateEditBounds(3, 8)).toEqual({ min: -4, max: 4 });
  });

  it("nudges overflow inward without jumping or allowing outward movement", () => {
    const outside = { x_meters: 5, y_meters: 2 };
    expect(
      movePointWithinFieldCoordinates(outside, 0.05, 0, asymmetricField),
    ).toEqual(outside);
    expect(
      movePointWithinFieldCoordinates(outside, -0.05, 0, asymmetricField),
    ).toEqual({ x_meters: 4.95, y_meters: 2 });
    expect(
      movePointWithinFieldCoordinates(
        { x_meters: 4, y_meters: -2.5 },
        0.05,
        -0.05,
        asymmetricField,
      ),
    ).toEqual({ x_meters: 4, y_meters: -2.5 });
  });

  it("keeps image padding below half of each Field dimension", () => {
    const normalized = normalizeFieldCoordinateGeometry({
      length_meters: 0.5,
      width_meters: 1,
      coordinate_offset_meters: 5,
      coordinate_offset_x_meters: 5,
      coordinate_offset_y_meters: -1,
    });

    expect(normalized.coordinate_offset_x_meters).toBe(
      fieldCoordinateOffsetMaximumMeters(0.5),
    );
    expect(normalized.coordinate_offset_y_meters).toBe(0);
    expect(normalized.coordinate_offset_meters).toBe(
      fieldCoordinateOffsetMaximumMeters(0.5),
    );
    const bounds = fieldCoordinateBounds(normalized);
    expect(bounds.minX).toBeCloseTo(-0.005);
    expect(bounds.maxX).toBeCloseTo(0.005);
    expect(bounds.minY).toBe(-0.5);
    expect(bounds.maxY).toBe(0.5);
  });
});
