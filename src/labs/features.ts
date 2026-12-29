export interface LabsFeature<Id extends string = string> {
  id: Id;
  name: string;
  description: string;
}

const registered = [] as const satisfies readonly LabsFeature[];

export type LabsFeatureId = (typeof registered)[number]["id"];

export const labsFeatures: readonly LabsFeature<LabsFeatureId>[] = registered;
