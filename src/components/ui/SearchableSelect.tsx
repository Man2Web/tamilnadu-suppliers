"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { focusNextFrom } from "@/lib/utils/formKeys";

export interface SearchableOption {
  value: string;
  label: string;
  /** Extra text that also matches the search (mobile number, size, code ...) */
  searchText?: string;
  /** Secondary line shown under the label */
  hint?: string;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  /** Offer a "clear selection" row/button (for optional fields) */
  clearLabel?: string;
  className?: string;
  ariaLabel?: string;
  /** Shows "+ Add new item" at the bottom of the list; called with what was typed in the search box */
  onCreate?: (typed: string) => void;
  createLabel?: string;
  /** Change this number to open the list from outside (e.g. Enter on the line above) */
  openSignal?: number;
  /** Enter with nothing typed and nothing marked: there is no more to pick, the person goes on */
  onNothing?: () => void;
  /** Called after an item is chosen (e.g. to move to the quantity box) */
  onChosen?: () => void;
  /** Looks like a "+ Add item" button instead of a box; the words are the placeholder */
  asButton?: boolean;
  /** The list is still on its way: says so instead of "not found", and offers nothing new to add */
  loading?: boolean;
}

const MAX_VISIBLE = 100; // keeps very large lists responsive; the search narrows them

/**
 * A select with a search box inside the open list. Filters as you type (case-insensitive, partial match on the label,
 * hint and extra search text), supports Arrow/Enter/Escape, keeps the chosen value, and works inside scrolling tables.
 * Typing on the closed box opens the list and searches; Tab in the list takes the marked item when something was typed.
 */
export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "-- Select --",
  searchPlaceholder = "Type to search...",
  emptyText = "No matches found",
  required,
  disabled,
  clearLabel,
  className = "",
  ariaLabel,
  onCreate,
  createLabel = "Add new item",
  openSignal,
  onChosen,
  onNothing,
  asButton,
  loading = false,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<{ top: number; left: number; width: number; up: boolean } | null>(null);
  // Phones and tablets: the list fills the screen above the keyboard instead of hanging under the box
  const [sheet, setSheet] = useState(false);
  const [sheetHeight, setSheetHeight] = useState<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  // Enter pressed while the list was still on its way: the first match is taken when it arrives
  const enterWaits = useRef(false);

  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return options;
    return options.filter((o) => {
      const haystack = `${o.label} ${o.hint || ""} ${o.searchText || ""}`.toLowerCase();
      return terms.every((t) => haystack.includes(t));
    });
  }, [options, query]);
  const visible = filtered.slice(0, MAX_VISIBLE);

  /** Puts the drop-down under (or above) the box; false when the box is not on the screen any more. */
  const place = () => {
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return false;
    const width = Math.min(Math.max(r.width, asButton ? 480 : 260), window.innerWidth - 16);
    const spaceBelow = window.innerHeight - r.bottom;
    setRect({
      top: spaceBelow < 280 && r.top > spaceBelow ? r.top : r.bottom + 4,
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      width,
      up: spaceBelow < 280 && r.top > spaceBelow,
    });
    return true;
  };

  /** What is marked before anything is typed: the chosen one, or none when Enter means "no more" */
  const markAtStart = () => Math.max(onNothing ? -1 : 0, options.findIndex((o) => o.value === value));

  const openPopup = (typed = "") => {
    if (disabled) return;
    setSheet(window.matchMedia("(max-width: 1023px), (pointer: coarse)").matches);
    if (!place()) {
      // Not on the screen (reached with the keyboard): bring it there, or the list has nowhere to open
      buttonRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
      place();
    }
    setQuery(typed);
    setActive(typed ? 0 : markAtStart());
    setOpen(true);
  };

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const choose = (v: string) => {
    onChange(v);
    close();
    onChosen?.();
  };

  // Opened from outside: bring it into view, then open it at once, so what is typed next goes into the search
  useEffect(() => {
    if (!openSignal) return;
    buttonRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
    buttonRef.current?.focus({ preventScroll: true });
    openPopup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);

  useEffect(() => {
    if (loading || !enterWaits.current) return;
    enterWaits.current = false;
    if (open && visible[0]) choose(visible[0].value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  useEffect(() => {
    // On a phone the keyboard hides half the list, so a short list opens without it
    if (!open || (sheet && options.length <= 8 && !query)) return;
    const box = searchRef.current;
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(box.value.length, box.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The full-screen list ends where the keyboard begins, and the page behind it stays still
  useEffect(() => {
    if (!open || !sheet) return;
    const vv = window.visualViewport;
    const fit = () => setSheetHeight(vv ? Math.round(vv.height) : null);
    fit();
    vv?.addEventListener("resize", fit);
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      vv?.removeEventListener("resize", fit);
      document.documentElement.style.overflow = before;
    };
  }, [open, sheet]);

  useEffect(() => {
    if (!open || sheet) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popupRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onScrollOrResize = (e: Event) => {
      if (popupRef.current && e.target instanceof Node && popupRef.current.contains(e.target)) return;
      // Stay with the box; close only when it has gone off the screen
      if (!place()) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, sheet]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(visible.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault(); // never submit the surrounding form from the search box
      const opt = visible[active];
      if (opt) choose(opt.value);
      else if (onNothing && !query.trim()) {
        setOpen(false);
        onNothing();
      }
      else if (loading) enterWaits.current = query.trim() !== "";
      else if (onCreate && !loading && query.trim()) create();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      // The list is drawn outside the form, so the way on to the next box is worked out here
      e.preventDefault();
      const opt = query.trim() && !e.shiftKey ? visible[active] : undefined;
      if (opt) choose(opt.value);
      else close();
      if ((!opt || !onChosen) && buttonRef.current) focusNextFrom(buttonRef.current, e.shiftKey);
    }
  };

  const create = () => {
    const typed = query.trim();
    setOpen(false);
    setQuery("");
    onCreate?.(typed);
  };

  const searchBox = (
    <div className={`flex items-center gap-2 px-3 border-b border-slate-200 ${sheet ? "h-12" : "h-11"}`}>
      <Search className="w-4 h-4 text-slate-500 shrink-0" />
      <input
        ref={searchRef}
        type="text"
        role="searchbox"
        autoComplete="off"
        autoCorrect="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(e.target.value.trim() ? 0 : markAtStart());
          enterWaits.current = false;
        }}
        onKeyDown={onSearchKey}
        placeholder={searchPlaceholder}
        aria-controls={listId}
        className="w-full h-full bg-transparent outline-none text-slate-900 placeholder:text-slate-400"
      />
      {query && (
        <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="w-9 h-9 -mr-2 shrink-0 flex items-center justify-center text-slate-500 hover:text-slate-700">
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  const list = (
    <ul ref={listRef} id={listId} role="listbox" className={`overflow-y-auto overscroll-contain py-1 ${sheet ? "flex-1 min-h-0" : "max-h-60"}`}>
      {clearLabel && !query && (
        <li
          role="option"
          aria-selected={value === ""}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose("")}
          className={`cursor-pointer text-slate-500 hover:bg-slate-100 ${sheet ? "px-4 py-3" : "px-3 py-2.5"}`}
        >
          {clearLabel}
        </li>
      )}
      {visible.length === 0 ? (
        <li className="px-3 py-3 text-center text-slate-500">{loading ? "Loading the list. Please wait…" : emptyText}</li>
      ) : (
        visible.map((o, i) => (
          <li
            key={o.value}
            data-idx={i}
            role="option"
            aria-selected={o.value === value}
            onMouseDown={(e) => e.preventDefault()}
            // Only when the mouse really moves: a mouse that just lies there must not change what the keys marked
            onMouseMove={(e) => (e.movementX || e.movementY) && i !== active && setActive(i)}
            onClick={() => choose(o.value)}
            className={`cursor-pointer ${sheet ? "px-4 py-3 border-b border-slate-100" : "px-3 py-2.5"} ${i === active && !sheet ? "bg-slate-100" : ""} ${
              o.value === value ? "font-medium text-blue-800" : "text-slate-900"
            }`}
          >
            <div className={sheet ? "" : "truncate"}>{o.label}</div>
            {o.hint && <div className="text-sm text-slate-500 truncate font-normal">{o.hint}</div>}
          </li>
        ))
      )}
      {filtered.length > MAX_VISIBLE && (
        <li className="px-3 py-2 text-center text-sm text-slate-500">
          Showing {MAX_VISIBLE} of {filtered.length}. Type more of the name to find it
        </li>
      )}
    </ul>
  );

  const createButton = onCreate && !loading ? (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={create}
      className={`w-full shrink-0 flex items-center gap-2 px-4 border-t border-slate-200 text-left text-blue-700 font-medium hover:bg-blue-50 ${sheet ? "min-h-14 pb-[env(safe-area-inset-bottom)]" : "h-11"}`}
    >
      <Plus className="w-4 h-4 shrink-0" />
      <span className="truncate">{query.trim() ? `${createLabel}: "${query.trim()}"` : createLabel}</span>
    </button>
  ) : null;

  return (
    <div className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? close(false) : openPopup())}
        onKeyDown={(e) => {
          if (open) return onSearchKey(e);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openPopup();
          } else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
            // Start typing the name: the list opens and searches
            e.preventDefault();
            openPopup(e.key);
          }
        }}
        className={
          asButton
            ? "w-full h-11 px-5 inline-flex items-center justify-center gap-2 rounded-lg border-2 border-blue-700 text-blue-800 bg-transparent hover:bg-blue-50 text-base font-medium disabled:opacity-60"
            : "w-full min-h-11 flex items-center justify-between gap-2 bg-white border border-slate-300 rounded-lg px-3 py-2 text-left text-base text-slate-900 disabled:opacity-60 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
        }
      >
        {asButton && <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />}
        <span className={`truncate ${selected || asButton ? "" : "text-slate-500"}`}>{selected ? selected.label : placeholder}</span>
        {!asButton && <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />}
      </button>

      {/* Lets the browser's required-field check work with a custom control */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => undefined}
          onFocus={() => buttonRef.current?.focus()}
          className="absolute inset-x-0 bottom-0 h-px w-full opacity-0 pointer-events-none"
        />
      )}

      {/* Drawn on the page itself, not inside the form: nothing around the box can cut it off or move it */}
      {open && !sheet && rect && createPortal(
        <div
          ref={popupRef}
          style={{
            position: "fixed",
            left: rect.left,
            width: rect.width,
            ...(rect.up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.top }),
            zIndex: 1200,
          }}
          className="bg-white rounded-xl shadow-[var(--shadow-float)] text-base overflow-hidden"
        >
          {searchBox}
          {list}
          {createButton}
        </div>,
        document.body
      )}

      {open &&
        sheet &&
        createPortal(
          <div
            className="fixed inset-0 z-[1200] bg-slate-900/40 flex items-start justify-center md:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel || searchPlaceholder}
            onClick={(e) => e.target === e.currentTarget && close(false)}
          >
            <div
              ref={popupRef}
              style={sheetHeight ? { height: sheetHeight } : undefined}
              className="w-full h-dvh md:h-auto md:max-h-[min(40rem,calc(100dvh-3rem))] md:max-w-xl bg-white md:rounded-2xl text-base flex flex-col overflow-hidden pt-[env(safe-area-inset-top)] md:pt-0"
            >
              <div className="flex items-center border-b border-slate-200 shrink-0">
                <div className="flex-1 min-w-0 [&>div]:border-0">{searchBox}</div>
                <button type="button" onClick={() => close(false)} className="h-12 px-4 text-blue-700 font-medium shrink-0">
                  Close
                </button>
              </div>
              {list}
              {createButton}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
