import { createStore, type StoreApi } from "zustand/vanilla";
import type { FieldFrameAnswer } from "../core/io/fieldFrame";
import type {
  FieldFrameConversion,
  FieldFrameGate,
  FieldFrameRequest,
} from "../platform/projectIo";

interface FieldFrameQuestion {
  request: FieldFrameRequest;
  answered: Promise<FieldFrameAnswer | null>;
  resolve(answer: FieldFrameAnswer | null): void;
}

export interface FieldFrameState extends FieldFrameGate {
  questions: readonly FieldFrameQuestion[];
  notices: readonly FieldFrameConversion[];
  answer(answer: FieldFrameAnswer | null): void;
  dismissNotice(): void;
}

export type FieldFrameStore = StoreApi<FieldFrameState>;

export function createFieldFrameStore(): FieldFrameStore {
  return createStore<FieldFrameState>((set, get) => ({
    questions: [],
    notices: [],
    ask(request) {
      const waiting = get().questions.find(
        (question) => question.request.sourceId === request.sourceId,
      );
      if (waiting) return waiting.answered;
      let resolve!: FieldFrameQuestion["resolve"];
      const answered = new Promise<FieldFrameAnswer | null>((settle) => {
        resolve = settle;
      });
      set(({ questions }) => ({
        questions: [...questions, { request, answered, resolve }],
      }));
      return answered;
    },
    answer(answer) {
      const [current, ...questions] = get().questions;
      set({ questions });
      current?.resolve(answer);
    },
    converted(conversion) {
      set(({ notices }) => ({
        notices: [
          ...notices.filter(
            ({ request }) => request.sourceId !== conversion.request.sourceId,
          ),
          conversion,
        ],
      }));
    },
    dismissNotice() {
      set(({ notices }) => ({ notices: notices.slice(1) }));
    },
  }));
}

export const fieldFrameStore = createFieldFrameStore();
