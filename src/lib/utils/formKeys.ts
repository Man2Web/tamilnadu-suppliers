import type React from "react";

/**
 * Pressing Enter in a box should not save the whole form (staff press Enter after typing a number and were thrown to
 * the saved page). Instead Enter moves to the next box, like Tab. Saving happens only with the Save button.
 * Pickers that use Enter themselves call preventDefault first, so they are left alone.
 */
export function enterMovesToNextField(e: React.KeyboardEvent<HTMLFormElement>) {
  if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing) return;
  const target = e.target as HTMLElement;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement) return;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  if (target instanceof HTMLInputElement && (target.type === "submit" || target.type === "button")) return;
  e.preventDefault();
  const fields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input, select, textarea")).filter(
    (el) => !el.hasAttribute("disabled") && el.tabIndex >= 0 && el.getAttribute("type") !== "hidden" && el.getClientRects().length > 0
  );
  const next = fields[fields.indexOf(target) + 1];
  next?.focus();
}
