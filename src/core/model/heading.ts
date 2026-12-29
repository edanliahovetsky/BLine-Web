import { roundToBLinePrecision } from "../io/blineJson";

export function authoredHeading(radians: number): number {
  return roundToBLinePrecision(radians);
}

export function headingFromDegrees(degrees: number): number {
  return authoredHeading((degrees * Math.PI) / 180);
}
