"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Shared pieces for the owner's reports: the links between reports, loading a
// report from its API, and plain money rows.

const REPORTS = [
  { href: "/reports", label: "Bills report" },
  { href: "/reports/gst", label: "GST report" },
  { href: "/reports/profit-loss", label: "Profit and loss" },
  { href: "/reports/balance-sheet", label: "Balance sheet" },
  { href: "/reports/tds", label: "TDS" },
];

/** Links between the reports, shown at the top of each one. */
export function ReportsHub() {
  const pathname = usePathname() || "";
  return (
    <nav aria-label="Reports" className="flex flex-wrap gap-2 print:hidden">
      {REPORTS.map((r) => {
        const on = pathname === r.href;
        return (
          <Link
            key={r.href}
            href={r.href}
            aria-current={on ? "page" : undefined}
            className={`h-9 px-3.5 inline-flex items-center rounded-full border text-sm ${
              on ? "bg-blue-700 border-blue-700 text-white font-medium" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {r.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Loads a report; shows nothing old while a new period is loading. */
export function useReport<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data: T | null; error: string | null }>({ url: "", data: null, error: null });
  useEffect(() => {
    let cancelled = false;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error || "Could not load the report. Please try again.");
        if (!cancelled) setResult({ url, data: body as T, error: null });
      })
      .catch((e: Error) => {
        if (!cancelled) setResult({ url, data: null, error: e.message || "Could not load the report. Please try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [url]);
  const ready = result.url === url;
  return { data: ready ? result.data : null, error: ready ? result.error : null, loading: !ready };
}

export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number.isFinite(n) ? n : 0
  );

export const dateLabel = (d?: string | null) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export function Card({ title, meta, children, className = "" }: { title?: string; meta?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl bg-white border border-slate-200 break-inside-avoid ${className}`}>
      {title && (
        <div className="px-5 pt-5">
          <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
          {meta && <p className="mt-1 text-sm text-slate-500">{meta}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

/** One line of a money list: label on the left, amount on the right. */
export function MoneyRow({
  label,
  amount,
  note,
  strong,
  minus,
  tone,
}: {
  label: React.ReactNode;
  amount: number;
  note?: React.ReactNode;
  strong?: boolean;
  /** Show as "− ₹x" (taken off). */
  minus?: boolean;
  tone?: "good" | "bad" | "warn";
}) {
  const colour = tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-700" : tone === "warn" ? "text-amber-700" : "text-slate-900";
  return (
    <div className={`flex items-baseline justify-between gap-4 py-2.5 ${strong ? "border-t border-slate-200 mt-1 pt-3" : ""}`}>
      <div className="min-w-0">
        <div className={`text-[15px] ${strong ? "font-semibold text-slate-900" : "text-slate-700"}`}>{label}</div>
        {note && <div className="text-sm text-slate-500">{note}</div>}
      </div>
      <div className={`text-[15px] tabular-nums shrink-0 ${strong ? "font-semibold" : ""} ${colour}`}>
        {minus ? "− " : ""}
        {money(amount)}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error"; children: React.ReactNode }) {
  const cls =
    tone === "warn"
      ? "border-amber-300 bg-amber-50 text-amber-900"
      : tone === "error"
        ? "border-rose-200 bg-rose-50 text-rose-800"
        : "border-slate-200 bg-slate-50 text-slate-700";
  return <div className={`rounded-lg border px-4 py-3 text-base ${cls}`}>{children}</div>;
}

export const thCls = "py-2.5 px-3 font-medium";
export const tdCls = "py-2 px-3";
