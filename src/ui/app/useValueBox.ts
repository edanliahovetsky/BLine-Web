import { useCallback, useEffect, useRef } from "react";
import { autoVelocityStore } from "../../state/autoVelocityStore";

const valueBoxes = "[data-editing-panel] input:not([type='checkbox'])";
const constraintBoxes = "[data-editing-panel='constraints'] input";
const numberBoxes = "[data-editing-panel] .bline-number-control input";

export function useValueBox(): { isInUse(): boolean; leave(): void } {
  const lastUsed = useRef<Element | null>(null);

  useEffect(() => {
    const { setHeld } = autoVelocityStore.getState();
    let pressed = false;
    const hold = (focused: EventTarget | null) => {
      const inBox = matches(focused, constraintBoxes);
      if (inBox || !pressed) setHeld(inBox);
    };
    const press = ({ target, button }: PointerEvent) => {
      pressed = button === 0;
      lastUsed.current = valueBoxAt(target);
      const { activeElement } = document;
      if (
        matches(activeElement, numberBoxes) &&
        !sharesControl(activeElement, target)
      ) {
        activeElement.blur();
      }
    };
    const release = () => {
      pressed = false;
      setTimeout(() => hold(document.activeElement));
    };
    const enter = ({ target }: Event) => {
      lastUsed.current = valueBoxAt(target);
      hold(target);
    };
    const leave = ({ relatedTarget }: FocusEvent) => hold(relatedTarget);
    const finish = ({ key }: KeyboardEvent) => {
      if (key === "Enter" || key === "Escape") lastUsed.current = null;
    };
    const unload = () => setHeld(false);
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    document.addEventListener("pointerdown", press, options);
    document.addEventListener("focusin", enter, options);
    document.addEventListener("focusout", leave, options);
    document.addEventListener("keydown", finish, options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("contextmenu", release, options);
    window.addEventListener("beforeunload", unload, options);
    window.addEventListener("pagehide", unload, options);
    return () => {
      listeners.abort();
      setHeld(false);
    };
  }, []);

  return {
    isInUse: useCallback(
      () => (lastUsed.current?.getClientRects().length ?? 0) > 0,
      [],
    ),
    leave: useCallback(() => {
      const { activeElement } = document;
      if (matches(activeElement, constraintBoxes)) activeElement.blur();
    }, []),
  };
}

function matches(
  target: EventTarget | null,
  selector: string,
): target is HTMLElement {
  return target instanceof HTMLElement && target.matches(selector);
}

function valueBoxAt(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(valueBoxes) : null;
}

function sharesControl(box: Element, target: EventTarget | null): boolean {
  return (
    target instanceof Node &&
    box.closest(".bline-number-control")!.contains(target)
  );
}
