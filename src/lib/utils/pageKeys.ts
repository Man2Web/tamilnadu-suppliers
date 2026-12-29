import { focusAndSelect, frontPopup, tabStops } from "./formKeys";

// ============================================================================
// The keys that work the same on every screen, so staff who type all day can leave the mouse alone:
//   Ctrl+S save · Ctrl+P print · Ctrl+E edit · Esc close or go back · / search
//   Up and Down walk through a list, Enter opens · Left and Right change the tab
//   Alt+1, 2, 3 … the menu · Enter goes to the next box · ? shows the list of keys
// They press the buttons that are already on the screen, so a key can never do more than the person may do.
// A screen can name its own button with data-key="save", "back" or "close".
// ============================================================================

const shown = (el: Element) => el.getClientRects().length > 0 && !el.closest("[inert]");
const usable = (el: HTMLElement) => shown(el) && !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true";
const first = (within: ParentNode, selector: string) => Array.from(within.querySelectorAll<HTMLElement>(selector)).find(usable) || null;
const main = () => document.querySelector<HTMLElement>("main");

const SEARCH = 'input[type="search"], :has(> svg.lucide-search) > input';
/** The search box of this screen (not the one in the bar at the top) */
const searchBox = () => {
  const m = main();
  return m && first(m, SEARCH);
};
const isSearch = (el: Element | null) => !!el && el.matches(SEARCH);

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  return el.matches("input, textarea, select") || (el as HTMLElement).isContentEditable || !!el.closest('[role="combobox"], [role="searchbox"], [role="listbox"]');
}

/** One line of a list: the link (or button) that opens it */
const lineLink = (row: Element) => first(row, "a[href]") || first(row, "button");
const lines = (within: ParentNode | null = main()) => Array.from(within?.querySelectorAll("tbody > tr, [data-row]") || []).filter((r) => shown(r) && lineLink(r));
/** What the search box found: the lines of its own part of the screen (data-list) when it has one */
const found = (box: Element) => lines(box.closest("[data-list]") || main());

function goToLine(row: Element | undefined): boolean {
  const link = row && lineLink(row);
  if (!link) return false;
  link.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
  return true;
}

const PRINT = 'a[href^="/api/documents/"][href$="/pdf"], a[href^="/api/documents/"][href*="/pdf?"]:not([href*="download"])';
const EDIT = 'a[href^="/bills/"][href$="/edit"], a[href^="/quotations/"][href$="/edit"]';

function saveButton(): HTMLElement | null {
  const place = frontPopup() || main();
  if (!place) return null;
  const named = first(place, '[data-key="save"]');
  if (named) return named;
  const form = document.activeElement?.closest("form");
  if (form && place.contains(form) && form.getAttribute("role") !== "search") {
    const own = first(form, 'button[type="submit"]');
    if (own) return own;
  }
  // Only when there is no doubt which one is meant
  const all = Array.from(place.querySelectorAll<HTMLElement>("button")).filter((b) => usable(b) && /^Save\b/.test((b.textContent || "").trim()));
  return all.length === 1 ? all[0] : null;
}

// Whole words only: "Cancel bill" and "Close bill" do something, "Cancel" and "Close" just leave
const CLOSE_WORDS = /^(Close|Close (this|window|preview|files?)|Cancel|No|No, .*|Not now|Go back|Back|Keep .*)$/i;
function closePopup(popup: HTMLElement) {
  const buttons = Array.from(popup.querySelectorAll<HTMLElement>("button")).filter(usable);
  const named = buttons.find((b) => b.dataset.key === "close");
  const close =
    named ||
    buttons.find((b) => CLOSE_WORDS.test(b.getAttribute("aria-label") || (b.textContent || "").trim())) ||
    buttons.find((b) => b.querySelector(":scope > svg.lucide-x"));
  close?.click();
}

/** Left and Right: the tab before or after the open one */
function changeTab(step: -1 | 1): boolean {
  const m = main();
  const bar = m && Array.from(m.querySelectorAll<HTMLElement>('[role="tablist"], [data-tabs]')).find(shown);
  if (!bar) return false;
  const tabs = Array.from(bar.querySelectorAll<HTMLElement>('[role="tab"], a')).filter(usable);
  const to = tabs[tabs.findIndex((t) => t.getAttribute("aria-selected") === "true" || t.getAttribute("aria-current") === "page") + step];
  if (!to) return false;
  to.click();
  to.focus({ preventScroll: true });
  to.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}

/** Enter in a box goes to the next box, and after the last one to the button that saves. */
function enterGoesOn(box: HTMLElement): boolean {
  if (!(box instanceof HTMLInputElement || box instanceof HTMLSelectElement) || /^(submit|button|file|image|reset)$/.test(box.type)) return false;
  const place = box.closest<HTMLElement>("form") || frontPopup();
  if (!place || place.getAttribute("role") === "search" || isSearch(box)) return false;
  const boxes = tabStops(place).filter((el) => el.matches('input, select, textarea, [role="combobox"]'));
  if (boxes.length < 2 || !boxes.includes(box)) return false; // one box only: Enter does what it always did
  const next = boxes[boxes.indexOf(box) + 1];
  if (next) focusAndSelect(next);
  else (first(place, '[data-key="save"]') || first(place, 'button[type="submit"]'))?.focus();
  return true;
}

export function startPageKeys({ showKeys }: { showKeys: () => void }): () => void {
  // What was open when the key went down: a pop-up may close itself before this code runs
  let popup: HTMLElement | null = null;
  const before = () => (popup = frontPopup());
  let pressed: Node | null = null;
  const onPointer = (e: PointerEvent) => (pressed = e.target as Node);

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const at = document.activeElement as HTMLElement | null;
    const nowhere = !at || at === document.body;
    const typing = isTyping(at);
    const ctrl = (e.ctrlKey || e.metaKey) && !(e.ctrlKey && e.metaKey);
    const done = () => e.preventDefault();

    if (ctrl && !e.altKey && !e.shiftKey) {
      const letter = e.key.toLowerCase();
      if (letter === "s") {
        done(); // never the browser's own "save this page"
        if (e.repeat) return;
        const button = saveButton();
        if (!button) return;
        // Leaving the box first takes over what was just typed, the same as pressing Save with the mouse
        if (typing) at?.blur();
        window.setTimeout(() => button.isConnected && usable(button) && button.click(), 0);
      } else if ((letter === "p" || letter === "e") && !popup) {
        const row = at?.closest("tr, [data-row]");
        const m = main();
        const to = letter === "p" ? (row && first(row, PRINT)) || (m && !searchBox() && first(m, PRINT)) : m && first(m, EDIT);
        if (!to) return;
        done();
        if (!e.repeat) to.click();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey) return;

    if (e.altKey) {
      const n = /^Digit([0-9])$/.exec(e.code)?.[1];
      if (!n || e.shiftKey || popup || (typing && !isSearch(at))) return;
      const link = document.querySelector<HTMLElement>(`[data-menu-key="${n}"]`);
      if (!link || !shown(link)) return;
      done();
      link.click();
      return;
    }

    if (e.key === "Escape") {
      if (popup) {
        if (!popup.isConnected || frontPopup() !== popup) return; // it closed itself
        done();
        return closePopup(popup);
      }
      if (isSearch(at)) {
        if (!(at as HTMLInputElement).value) at?.blur();
        return; // the browser empties the box
      }
      const m = main();
      if (!m) return;
      const back = first(m, '[data-key="back"]');
      if (back) {
        done();
        return back.click();
      }
      if (typing) return at?.blur();
      // A form that could lose what was typed is left only with its own button
      if (first(m, 'form button[type="submit"]')) return;
      const link = first(m, ":is(a, button):has(> svg.lucide-arrow-left)");
      if (link) {
        done();
        link.click();
      }
      return;
    }

    if (e.key === "F1" || (e.key === "?" && !typing)) {
      done();
      if (!popup) showKeys();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      if (at && isSearch(at) && main()?.contains(at) && !popup) {
        if (goToLine(found(at)[0])) done();
      } else if (at && enterGoesOn(at)) done();
      return;
    }

    // First Tab on a new screen: straight to the screen itself, not through the whole menu
    if (e.key === "Tab" && !e.shiftKey && nowhere && !popup && !(pressed?.isConnected && pressed !== document.body)) {
      const to = main() && tabStops(main()!)[0];
      if (to) {
        done();
        focusAndSelect(to);
      }
      return;
    }
    if (popup) return;

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (e.shiftKey) return;
      const search = searchBox();
      const list = lines();
      const row = at?.closest("tr, [data-row]");
      const now = row && !typing ? list.indexOf(row) : -1;
      if (now >= 0) {
        const to = now + (e.key === "ArrowDown" ? 1 : -1);
        if (to < 0) focusAndSelect(search);
        else goToLine(list[to]);
        done();
      } else if (e.key === "ArrowDown" && ((search && at === search) || (nowhere && (search || main()?.querySelector("[data-row]"))))) {
        if (goToLine((search ? found(search) : list)[0])) done();
      }
      return;
    }
    if (typing) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (!e.shiftKey && changeTab(e.key === "ArrowRight" ? 1 : -1)) done();
      return;
    }
    if (e.key === "/") {
      const box = searchBox() || first(document, 'header input[type="search"]');
      if (box) {
        done();
        focusAndSelect(box);
      }
      return;
    }
    // On a list, just start typing: the letters go to its search box
    if (e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key)) {
      const box = searchBox();
      if (box && (nowhere || at?.closest("tbody, [data-row], [data-tabs]"))) focusAndSelect(box);
    }
  };

  window.addEventListener("keydown", before, true);
  window.addEventListener("keydown", onKey);
  document.addEventListener("pointerdown", onPointer, true);
  return () => {
    window.removeEventListener("keydown", before, true);
    window.removeEventListener("keydown", onKey);
    document.removeEventListener("pointerdown", onPointer, true);
  };
}
