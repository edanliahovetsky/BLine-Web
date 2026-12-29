import { createStore } from "zustand/vanilla";
import type { LabsFeatureId } from "../labs/features";
import { rememberLabsFeature } from "../userData";
import { useStoreSelector } from "./react";

interface LabsState {
  enabledIds: readonly string[];
  lessonActive: boolean;
}

export const labsStore = createStore<LabsState>(() => ({
  enabledIds: [],
  lessonActive: false,
}));

const isOn = (state: LabsState, id: LabsFeatureId) =>
  !state.lessonActive && state.enabledIds.includes(id);

export function hydrateLabs(enabledIds: readonly string[]): void {
  labsStore.setState({ enabledIds });
}

export function setLabsLessonActive(lessonActive: boolean): void {
  labsStore.setState({ lessonActive });
}

export function setLabsFeature(id: LabsFeatureId, on: boolean): void {
  hydrateLabs(rememberLabsFeature(id, on));
}

export function isLabsFeatureOn(id: LabsFeatureId): boolean {
  return isOn(labsStore.getState(), id);
}

export function useLabsFeature(id: LabsFeatureId): boolean {
  return useStoreSelector(labsStore, (state) => isOn(state, id));
}
