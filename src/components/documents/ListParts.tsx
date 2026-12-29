"use client";

import React from "react";
import Link from "next/link";
import { Search } from "lucide-react";

// Parts the Bills and Quotations lists share, so both work the same way.

export interface ListTab {
  key: string;
  label: string;
  count?: number;
}

/** The tabs above a list. The chosen one is in the address (?show=out), so Back and saved links work. */
export function ListTabs({ tabs, now, base, label }: { tabs: ListTab[]; now: string; base: string; label: string }) {
  return (
    <nav aria-label={label} data-tabs className="flex gap-1 overflow-x-auto border-b border-slate-300 [scrollbar-width:none]">
      {tabs.map((t, i) => (
        <Link
          key={t.key}
          href={i === 0 ? base : `${base}?show=${t.key}`}
          scroll={false}
          aria-current={now === t.key ? "page" : undefined}
          className={`shrink-0 inline-flex items-center gap-1.5 h-11 px-3.5 border-b-[3px] text-base whitespace-nowrap ${now === t.key ? "border-[var(--brand)] text-slate-900 font-semibold" : "border-transparent text-slate-600 hover:text-slate-900"}`}
        >
          {t.label}
          {!!t.count && <span className="text-sm font-normal text-slate-500 tabular-nums">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function ListSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative flex-1 min-w-60">
      <span className="sr-only">Search</span>
      <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" strokeWidth={1.75} aria-hidden="true" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="w-full h-11 pl-10 pr-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900" />
    </label>
  );
}

/** Small round-cornered button with only a picture; its name is read out and shown on hover. */
export const iconBtn = "inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-600 hover:bg-slate-200/70 transition-colors";

/** The whole row opens the page, except its own links and buttons. */
export function rowOpens(open: () => void) {
  return (e: React.MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement).closest("a, button, input, select, label")) return;
    if (window.getSelection()?.toString()) return;
    open();
  };
}

/** Under the list: how many are not shown yet. */
export function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="p-3 text-center border-t border-slate-200">
      <button type="button" onClick={onMore} className="h-11 px-5 rounded-lg border border-slate-300 bg-white text-base font-medium text-slate-800 hover:bg-slate-50">
        Show more ({total - shown} left)
      </button>
    </div>
  );
}
