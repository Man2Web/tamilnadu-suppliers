"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { Company } from "@/lib/types";
import { isGstRegistered } from "@/lib/calculations/financial";
import { companyLabel } from "@/lib/books/companies";

// Shared pieces for the owner's reports: the links between reports, the
// company choice (kept in the address as ?companyId=), loading a report from
// its API, and plain money rows.
//
// Pages that use these must be inside <Suspense> (they read the address).

const REPORTS = [
  { href: "/reports/bills", label: "Bills report" },
  { href: "/reports/stock", label: "Stock report" },
  { href: "/reports/gst", label: "GST report" },
  { href: "/reports/profit-loss", label: "Profit and loss" },
  { href: "/reports/balance-sheet", label: "Balance sheet" },
  { href: "/reports/tds", label: "TDS" },
];

/** Links between the reports, shown at the top of each one. The company chosen goes along. */
export function ReportsHub() {
  const pathname = usePathname() || "";
  const companyId = useSearchParams().get("companyId") || "";
  const suffix = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
  return (
    <nav aria-label="Reports" className="inline-flex flex-wrap gap-0.5 p-0.5 rounded-xl bg-[var(--fill)] print:hidden">
      {REPORTS.map((r) => {
        const on = pathname === r.href;
        return (
          <Link
            key={r.href}
            href={`${r.href}${suffix}`}
            aria-current={on ? "page" : undefined}
            className={`h-9 px-3.5 inline-flex items-center rounded-[1rem] text-sm ${
              on ? "bg-white text-slate-900 font-semibold shadow-[0_2px_6px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.05)]" : "text-slate-700 hover:text-slate-900"
            }`}
          >
            {r.label}
          </Link>
        );
      })}
    </nav>
  );
}

export interface ReportCompanyOption {
  id: string;
  name: string;
  isActive: boolean;
  gst: boolean;
}

/**
 * The company the reports are for, from the address (?companyId=; empty = all companies),
 * and the companies to choose from. Changing it keeps the other parts of the address.
 */
export function useReportCompany() {
  const params = useSearchParams();
  const pathname = usePathname() || "";
  const companyId = params.get("companyId") || "";
  const [companies, setCompanies] = useState<ReportCompanyOption[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/companies", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .catch(() => [])
      .then((rows: Company[]) => {
        if (cancelled) return;
        const list = (Array.isArray(rows) ? rows : []).map((c) => ({
          id: c.id,
          name: companyLabel(c),
          isActive: c.isActive !== false,
          gst: isGstRegistered(c.gstType),
        }));
        // Switched-on companies first (oldest first, as the list comes), then switched-off ones.
        setCompanies([...list.filter((c) => c.isActive), ...list.filter((c) => !c.isActive)]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setCompanyId = (id: string) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("companyId", id);
    else next.delete("companyId");
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };

  const chosen = (companies || []).find((c) => c.id === companyId) || null;
  /** Query string part for a report API: "&companyId=…" or "". */
  const apiParam = companyId ? `&companyId=${encodeURIComponent(companyId)}` : "";
  return { companyId, setCompanyId, companies, chosen, apiParam };
}

/**
 * "Company" choice for a report: All companies (when allowed) and each company by name.
 * Not shown when there is only one company.
 */
export function CompanyPicker({
  companies,
  value,
  onChange,
  allowAll = true,
  className = "",
}: {
  companies: ReportCompanyOption[] | null;
  value: string;
  onChange: (id: string) => void;
  allowAll?: boolean;
  className?: string;
}) {
  if (!companies || companies.length <= 1) return null;
  const known = !value || companies.some((c) => c.id === value);
  return (
    <label className="flex items-center gap-2 min-w-0 max-w-full text-sm text-slate-600 print:hidden">
      <span className="shrink-0">Company</span>
      {/* Long company names must not push the page wider than the screen */}
      <select aria-label="Company" value={known ? value : ""} onChange={(e) => onChange(e.target.value)} className={`${className} min-w-0 max-w-full sm:max-w-xs`}>
        {allowAll && <option value="">All companies</option>}
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.isActive ? "" : " (switched off)"}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Name of the report – Company" when one company is chosen. */
export const reportTitle = (title: string, company?: { name: string } | null) => (company?.name ? `${title} – ${company.name}` : title);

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
