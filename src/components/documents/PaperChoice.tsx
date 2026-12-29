"use client";

import { useSyncExternalStore } from "react";
import { PAPER_COOKIE, paperFromCookies, type Paper } from "@/lib/pdf/paper";

const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const now = (): Paper => paperFromCookies(document.cookie) || "a4";

/** A4 or A5 for Print, Download and WhatsApp. The choice stays on this phone or computer. */
export default function PaperChoice() {
  const paper = useSyncExternalStore(subscribe, now, () => "a4" as Paper);
  const pick = (p: Paper) => {
    document.cookie = `${PAPER_COOKIE}=${p}; path=/; max-age=31536000; samesite=lax`;
    listeners.forEach((f) => f());
  };
  return (
    <div role="radiogroup" aria-label="Paper size" className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
      {([["a4", "A4", "Normal A4 paper"], ["a5", "A5 half sheet", "A5: half of an A4 sheet"]] as const).map(([value, label, title]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={paper === value}
          title={title}
          onClick={() => pick(value)}
          className={`min-h-9 px-3 rounded-md text-sm whitespace-nowrap ${paper === value ? "bg-slate-800 text-white font-medium" : "text-slate-700 hover:bg-slate-100"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
