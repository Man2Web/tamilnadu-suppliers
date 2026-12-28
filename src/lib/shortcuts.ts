// ============================================================================
// TAMILNADU SUPPLIERS - KEYBOARD SHORTCUTS (rules shared by the browser and the server)
// Each person sets their own in Settings -> Shortcuts: Ctrl + a letter opens a page from the menu.
// Pure functions only (no React, no database), so the same checks run on both sides and in tests.
// ============================================================================

export interface UserShortcut {
  /** One lower-case letter, a to z. Pressed with Ctrl. */
  key: string;
  /** The page it opens, exactly as in the menu (for example "/quotations/create"). */
  href: string;
}

/** Used until the person saves their own list. */
export const DEFAULT_SHORTCUTS: readonly UserShortcut[] = [
  { key: "q", href: "/quotations/create" },
  { key: "b", href: "/bills/create" },
  // Ctrl+C was always Customers; copying still works whenever text is selected
  { key: "c", href: "/customers" },
];

/** Letters the browser needs (copy, paste, print, new tab and so on), with what they do there. */
// (C is not here: Ctrl+C copies when text is selected, and opens the shortcut page otherwise.)
export const BROWSER_KEYS: Readonly<Record<string, string>> = {
  v: "Paste",
  x: "Cut",
  a: "Select all",
  z: "Undo",
  y: "Redo",
  p: "Print",
  s: "Save",
  f: "Find",
  t: "New tab",
  w: "Close tab",
  n: "New window",
  r: "Reload page",
  l: "Address bar",
  d: "Bookmark",
  h: "History",
  j: "Downloads",
};

/** Only nine letters are free, so a longer list can only be a mistake. */
export const MAX_SHORTCUTS = 26;

const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");

/** "Ctrl+Q". Always Ctrl: on a Mac, Cmd+Q would quit the browser instead. */
export function shortcutHint(key: string): string {
  return `Ctrl+${key.toUpperCase()}`;
}

/** Letters a shortcut may use: not one the browser needs. */
export const USABLE_KEYS: readonly string[] = LETTERS.filter((k) => !BROWSER_KEYS[k]);

/** Usable letters not yet taken in this list. */
export function freeKeys(list: readonly UserShortcut[]): string[] {
  const used = new Set(list.map((s) => s.key));
  return USABLE_KEYS.filter((k) => !used.has(k));
}

/**
 * Why this letter cannot be added to the list, in plain words, or null when it can.
 * `pageName` names the page a letter already opens, for the message.
 */
export function keyProblem(
  rawKey: string,
  list: readonly UserShortcut[],
  pageName: (href: string) => string = (href) => href
): string | null {
  const key = String(rawKey ?? "").trim().toLowerCase();
  if (!key) return "Type a letter.";
  if (!/^[a-z]$/.test(key)) return "Type one letter, from A to Z.";
  const browserUse = BROWSER_KEYS[key];
  if (browserUse) return `${shortcutHint(key)} is the browser's ${browserUse} key. Choose another letter.`;
  const taken = list.find((s) => s.key === key);
  if (taken) return `${shortcutHint(key)} already opens ${pageName(taken.href)}. Choose another letter, or remove that one first.`;
  return null;
}

/** ok: the cleaned list in `shortcuts`; not ok: the reason in `error`, in plain words. */
export interface ShortcutCheck {
  ok: boolean;
  shortcuts: UserShortcut[];
  error: string;
}

const refuse = (error: string): ShortcutCheck => ({ ok: false, shortcuts: [], error });

/**
 * Checks a whole list before it is saved (the server runs this on every save).
 * `allowedHrefs`: the pages this person may open from their menu.
 */
export function checkShortcuts(input: unknown, allowedHrefs: Iterable<string>): ShortcutCheck {
  if (!Array.isArray(input)) return refuse("The shortcut list could not be read. Please try again.");
  if (input.length > MAX_SHORTCUTS) return refuse("That is too many shortcuts.");
  const allowed = new Set(allowedHrefs);
  const clean: UserShortcut[] = [];
  for (const item of input) {
    const key = String((item as { key?: unknown })?.key ?? "").trim().toLowerCase();
    const href = String((item as { href?: unknown })?.href ?? "").trim();
    const problem = keyProblem(key, clean);
    if (problem) {
      // A second use of a letter gets its own message: the list itself has the same letter twice
      return refuse(
        clean.some((s) => s.key === key) ? `${shortcutHint(key)} is in the list twice. Each letter can open only one page.` : problem
      );
    }
    if (!href) return refuse(`Choose the page ${shortcutHint(key)} opens.`);
    if (!allowed.has(href)) return refuse(`${shortcutHint(key)} opens a page your account cannot open. Remove it and try again.`);
    clean.push({ key, href });
  }
  return { ok: true, shortcuts: clean, error: "" };
}

/** Pages that became tabs of the Bills page: a shortcut saved for one of them opens the Bills page. */
const NOW_IN_BILLS = new Set(["/bills/finished", "/bills/cancelled", "/bills/make", "/reprint"]);

/** The saved list as stored, or null when there is none (or it cannot be read). Never throws. */
export function readSavedShortcuts(raw: unknown): UserShortcut[] | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  return value
    .map((s) => ({ key: String(s?.key ?? "").toLowerCase(), href: String(s?.href ?? "") }))
    .map((s) => (NOW_IN_BILLS.has(s.href) ? { ...s, href: "/bills" } : s))
    .filter((s) => /^[a-z]$/.test(s.key) && s.href.startsWith("/"));
}

/** The shortcuts in use: the person's own list, or the standard ones when they never saved any. */
export function effectiveShortcuts(saved: readonly UserShortcut[] | null | undefined): UserShortcut[] {
  return (saved ?? DEFAULT_SHORTCUTS).map((s) => ({ ...s }));
}

/** "Ctrl+Q" for the page's shortcut, or null when it has none. */
export function hintForHref(list: readonly UserShortcut[], href: string): string | null {
  const found = list.find((s) => s.href === href);
  return found ? shortcutHint(found.key) : null;
}
