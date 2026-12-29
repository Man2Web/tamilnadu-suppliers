import type React from "react";

const CAN_FOCUS = "input, select, textarea, button, a[href], summary, [tabindex]";
/** Boxes to fill in; an item list is a button that behaves like a box */
const TYPE_IN = 'input, select, textarea, [role="combobox"]';

const canFocus = (el: HTMLElement) =>
  !el.hasAttribute("disabled") && el.tabIndex >= 0 && el.getAttribute("type") !== "hidden" && el.getClientRects().length > 0 && !el.closest("[inert]");

/** Everything the Tab key stops at inside this part of the page, in order. */
export function tabStops(within: ParentNode): HTMLElement[] {
  return Array.from(within.querySelectorAll<HTMLElement>(CAN_FOCUS)).filter(canFocus);
}

/** Goes to a box and marks what is in it, so typing replaces it (the same as arriving with the Tab key). */
export function focusAndSelect(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.focus();
  if (el instanceof HTMLInputElement && !["checkbox", "radio", "date", "time", "file"].includes(el.type)) el.select();
}

/** The next (or the one before) stop of the Tab key, seen from this element, inside the same pop-up or page. */
export function focusNextFrom(el: HTMLElement, back = false) {
  const stops = tabStops(el.closest<HTMLElement>('[role="dialog"], .fixed.inset-0') || document.body);
  const at = stops.indexOf(el);
  focusAndSelect(stops[at + (back ? -1 : 1)] || el);
}

/**
 * Pressing Enter in a box should not save the whole form (staff press Enter after typing a number and were thrown to
 * the saved page). Instead Enter moves to the next box, like Tab. Saving happens only with the Save button.
 * Pickers that use Enter themselves call preventDefault first, so they are left alone.
 */
export function enterMovesToNextField(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing) return;
  const target = e.target as HTMLElement;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement) return;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  if (target instanceof HTMLInputElement && (target.type === "submit" || target.type === "button")) return;
  e.preventDefault();
  const fields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(TYPE_IN)).filter(canFocus);
  focusAndSelect(fields[fields.indexOf(target) + 1]);
}

/** The pop-up in front of all others, if one is open. */
export function frontPopup(): HTMLElement | null {
  const open = Array.from(document.querySelectorAll<HTMLElement>(".fixed.inset-0")).filter((b) => b.getClientRects().length > 0 && tabStops(b).length > 0);
  const layer = (b: HTMLElement) => Number(getComputedStyle(b).zIndex) || 0;
  return open.reduce<HTMLElement | null>((top, b) => (!top || top.contains(b) || layer(b) >= layer(top) ? b : top), null);
}

/**
 * While a pop-up is open the Tab key stays in it: the first Tab goes to its first box, and after the last button it
 * starts again at the top. Without this, Tab walked through the page behind the pop-up. Returns the switch-off.
 */
export function keepTabInPopups(): () => void {
  let pressed: Node | null = null;
  const onPointer = (e: PointerEvent) => (pressed = e.target as Node);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const box = frontPopup();
    if (!box) return;
    const stops = tabStops(box);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    let to: HTMLElement | undefined;
    if (at >= 0) {
      if (e.shiftKey && at === 0) to = stops[stops.length - 1];
      else if (!e.shiftKey && at === stops.length - 1) to = stops[0];
    } else if (box.contains(document.activeElement) || (document.activeElement === document.body && pressed && pressed !== box && box.contains(pressed))) {
      return; // pressed an empty spot in the pop-up: the browser goes on from there
    } else {
      to = e.shiftKey ? stops[stops.length - 1] : stops.find((s) => s.matches(TYPE_IN)) || stops[0];
    }
    if (!to) return;
    e.preventDefault();
    focusAndSelect(to);
  };
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("keydown", onKey);
  return () => {
    document.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("keydown", onKey);
  };
}
