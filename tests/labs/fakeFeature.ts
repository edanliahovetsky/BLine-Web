import type { LabsFeature } from "../../src/labs/features";

export const fakeFeature: LabsFeature = {
  id: "fake-feature",
  name: "Example feature",
  description: "A stand-in that shows how a Labs feature looks in Settings.",
};

export function labsFeaturesModule(features: readonly LabsFeature[]): string {
  return `export const labsFeatures = ${JSON.stringify(features)};`;
}
