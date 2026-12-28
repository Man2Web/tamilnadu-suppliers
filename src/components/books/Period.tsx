"use client";

import React, { useMemo, useState } from "react";
import { dateLabel, fieldCls, todayInIndia } from "@/components/books/ui";

// The "which dates" choice above the accounts lists: the same words and the same rules on every screen.

export type PeriodKey = "today" | "yesterday" | "month" | "last-month" | "year" | "last-year" | "all" | "custom";

const WORDS: Record<PeriodKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  month: "This month",
  "last-month": "Last month",
  year: "This financial year",
  "last-year": "Last financial year",
  all: "All dates",
  custom: "Choose dates",
};

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** First and last day of a period (YYYY-MM-DD), or null for all dates. The financial year is 1 April to 31 March. */
export function periodRange(period: PeriodKey, today: string, custom: { from: string; to: string }): { from: string; to: string } | null {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const fy = m >= 4 ? y : y - 1;
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      return { from: d, to: d };
    }
    case "month":
      return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
    case "last-month": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDay(py, pm))}` };
    }
    case "year":
      return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` };
    case "last-year":
      return { from: `${fy - 1}-04-01`, to: `${fy}-03-31` };
    case "custom":
      // Typed the wrong way round: still the same dates
      return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
    default:
      return null;
  }
}

export function usePeriod(start: PeriodKey, choices: PeriodKey[]) {
  const today = todayInIndia();
  const [period, setPeriod] = useState<PeriodKey>(start);
  const [custom, setCustom] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const range = useMemo(() => periodRange(period, today, custom), [period, today, custom]);

  /** Is this day inside the chosen dates? */
  const covers = (day?: string | null) => !range || (!!day && day.slice(0, 10) >= range.from && day.slice(0, 10) <= range.to);
  const label = !range ? "All dates" : range.from === range.to ? dateLabel(range.from) : `${dateLabel(range.from)} to ${dateLabel(range.to)}`;

  const picker = (
    <>
      <select aria-label="Dates" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
        {choices.map((c) => (
          <option key={c} value={c}>
            {WORDS[c]}
          </option>
        ))}
      </select>
      {period === "custom" && (
        <>
          {(["from", "to"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm text-slate-600">
              {k === "from" ? "From" : "To"}
              <input type="date" value={custom[k]} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, [k]: e.target.value }))} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
            </label>
          ))}
        </>
      )}
    </>
  );
  return { period, setPeriod, range, covers, label, picker };
}
