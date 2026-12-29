import { useEffect, useRef, type RefObject } from "react";
import { autoVelocityStore } from "../../state/autoVelocityStore";

export function useEditingPanel(): RefObject<boolean> {
  const inPanel = useRef(false);
  useEffect(() => {
    const { setHeld } = autoVelocityStore.getState();
    const enter = ({ target }: Event) => {
      inPanel.current =
        target instanceof Element &&
        target.closest("[data-editing-panel]") !== null;
      setHeld(isConstraintBox(document.activeElement));
    };
    const leave = ({ relatedTarget }: FocusEvent) =>
      setHeld(isConstraintBox(relatedTarget));
    document.addEventListener("pointerdown", enter, true);
    document.addEventListener("focusin", enter, true);
    document.addEventListener("focusout", leave, true);
    return () => {
      document.removeEventListener("pointerdown", enter, true);
      document.removeEventListener("focusin", enter, true);
      document.removeEventListener("focusout", leave, true);
      setHeld(false);
    };
  }, []);
  return inPanel;
}

function isConstraintBox(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.matches("[data-editing-panel='constraints'] input")
  );
}
