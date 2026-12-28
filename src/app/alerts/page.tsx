"use client";

import React, { useState } from "react";
import GoodsWork, { useGoodsWork } from "@/components/home/GoodsWork";

const RANGES = [
  { days: 0, label: "Today and late", when: "today" },
  { days: 1, label: "Till tomorrow", when: "today or tomorrow" },
  { days: 7, label: "7 days", when: "in the next 7 days" },
  { days: 30, label: "30 days", when: "in the next 30 days" },
];

/** Goods out and back: what must be sent, and what must come back, the late ones first. */
export default function GoodsPage() {
  const [range, setRange] = useState(RANGES[2]);
  const { work, error, retry } = useGoodsWork(range.days);
  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Goods out and back</h1>
        <div role="group" aria-label="Days to show" className="grid grid-cols-4 max-sm:w-full rounded-lg border border-slate-300 bg-white overflow-hidden divide-x divide-slate-300">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              aria-pressed={range.days === r.days}
              onClick={() => setRange(r)}
              className={`min-h-11 px-1 sm:px-4 py-1 text-[15px] sm:text-base leading-tight ${range.days === r.days ? "bg-[var(--menu)] text-white font-semibold" : "text-slate-800 hover:bg-slate-50"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <p role="alert" className="bg-white border border-slate-200 rounded-xl p-6 text-base text-rose-700">
          {error}{" "}
          <button type="button" onClick={retry} className="font-semibold underline">Try again</button>
        </p>
      ) : !work ? (
        <p role="status" className="py-12 text-center text-base text-slate-600">Loading…</p>
      ) : (
        <GoodsWork work={work} when={range.when} />
      )}
    </div>
  );
}
