import { createStore } from "zustand/vanilla";
import type { LabsFeatureId } from "../labs/features";
import { rememberLabsFeature } from "../userData";
import { useStoreSelector } from "./react";

interface LabsState {
  enabledIds: readonly string[];
}

export const labsStore = createStore<LabsState>(() => ({ enabledIds: [] }));

export function hydrateLabs(enabledIds: readonly string[]): void {
  labsStore.setState({ enabledIds });
}

export function setLabsFeature(id: LabsFeatureId, on: boolean): void {
  hydrateLabs(rememberLabsFeature(id, on));
}

export function isLabsFeatureOn(id: LabsFeatureId): boolean {
  return labsStore.getState().enabledIds.includes(id);
}

export function useLabsFeature(id: LabsFeatureId): boolean {
  return useStoreSelector(labsStore, (state) => state.enabledIds.includes(id));
}
