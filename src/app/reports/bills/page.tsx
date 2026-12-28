"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import type { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { depositsHeldOn, isLiveBill, moneyToCollect } from "@/lib/books/dashboard";
import { useAuth } from "@/lib/auth/AuthContext";
import { CompanyPicker, ReportsHub, reportTitle, useReportCompany } from "@/components/reports/ReportParts";
import DownloadExcel from "@/components/ui/DownloadExcel";
import { usePeriod } from "@/components/books/Period";

// ============================================================================
// Bills report: every bill raised (not drafts, not cancelled) with its total
// and the money still to collect. Same rules as Home, so the numbers match.
// For all companies or one (?companyId=, filtered by the bills API).
// ============================================================================


const dateLabel = (d?: string | null) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export default function ReportsPage() {
  return (
    <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading…</p>}>
      <BillsReport />
    </Suspense>
  );
}

function BillsReport() {
  // The money reports (GST, profit and loss, balance sheet, TDS) are for the owner and admins only.
  const { isAdmin } = useAuth();
  const { companyId, setCompanyId, companies, chosen } = useReportCompany();
  const [result, setResult] = useState<{ companyId: string; bills: Bill[] | null; error: string | null } | null>(null);
  const dates = usePeriod("year", ["month", "last-month", "year", "last-year", "all", "custom"]);

  useEffect(() => {
    let cancelled = false;
    const url = companyId ? `/api/bills?companyId=${encodeURIComponent(companyId)}` : "/api/bills";
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const d = await res.json().catch(() => null);
        if (!res.ok) throw new Error(d?.error || "Could not load the bills.");
        if (!cancelled) setResult({ companyId, bills: Array.isArray(d) ? d : [], error: null });
      })
      .catch((e: Error) => !cancelled && setResult({ companyId, bills: null, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [companyId]);
  // Nothing old is shown while another company's bills load.
  const ready = result?.companyId === companyId;
  const bills = ready ? result.bills : null;
  const error = ready ? result.error : null;
  const manyCompanies = (companies?.length || 0) > 1;

  const inWords = dates.range ? dates.label : "";

  // Drafts and cancelled bills are not sales (same rule as Home).
  const liveBills = useMemo(() => (bills || []).filter(isLiveBill), [bills]);
  const shown = liveBills
    .filter((b) => dates.covers(b.billDate))
    .sort((a, b) => String(b.billDate).localeCompare(String(a.billDate)) || String(b.billNumber).localeCompare(String(a.billNumber)));
  const sales = shown.reduce((s, b) => s + (Number(b.grandTotal) || 0), 0);
  const shownTaxable = shown.reduce((s, b) => s + (Number(b.taxableAmount) || 0), 0);
  const shownTax = shown.reduce((s, b) => s + (Number(b.totalTax) || 0), 0);
  const shownToCollect = moneyToCollect(shown).total;
  // Money to collect and deposits held are for all bills as of today, exactly as on Home.
  const toCollect = moneyToCollect(bills || []);
  const deposits = depositsHeldOn(bills || []);
  // The Company column is left out when one company is chosen (every line would say the same).
  const showCompany = !companyId;
  const columns = showCompany ? 8 : 7;

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto">
      {isAdmin && <ReportsHub />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-indigo-600" />
            {reportTitle("Bills report", companyId ? chosen : null)}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Bills raised, money to collect and deposits held{!companyId && manyCompanies ? " for all companies" : ""}. Drafts and cancelled
            bills are not counted.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 min-w-0 max-w-full">
          <CompanyPicker
            companies={companies}
            value={companyId}
            onChange={setCompanyId}
            className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-300"
          />
          {dates.picker}
          <DownloadExcel
            file={`Bills ${dates.label}`}
            disabled={!shown.length}
            sheets={() => [
              {
                name: "Bills",
                about: [companyId ? chosen?.name || "" : "All companies", dates.label],
                rows: shown,
                columns: [
                  { label: "Bill no.", value: (b: Bill) => b.billNumber },
                  { label: "Date", type: "date", value: (b: Bill) => b.billDate },
                  { label: "Company", width: 26, value: (b: Bill) => b.companySnapshot?.displayName || b.companySnapshot?.name },
                  { label: "Customer", width: 30, value: (b: Bill) => b.customerName },
                  { label: "Customer GSTIN", value: (b: Bill) => b.customerGstin },
                  { label: "Before GST", type: "money", value: (b: Bill) => b.taxableAmount },
                  { label: "CGST", type: "money", value: (b: Bill) => b.cgstAmount },
                  { label: "SGST", type: "money", value: (b: Bill) => b.sgstAmount },
                  { label: "IGST", type: "money", value: (b: Bill) => b.igstAmount },
                  { label: "Bill total", type: "money", value: (b: Bill) => b.grandTotal },
                  { label: "Money to collect", type: "money", value: (b: Bill) => Math.max(0, Number(b.balanceDue) || 0) },
                ],
              },
            ]}
          />
        </div>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{error}</div>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-sm text-slate-500">Sales</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">{formatINR(sales)}</div>
          <div className="text-sm text-slate-500 mt-1">
            {shown.length} {shown.length === 1 ? "bill" : "bills"} {inWords ? `· ${inWords}` : "in all"}
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-sm text-slate-500">Money to collect</div>
          <div className="text-2xl font-semibold text-amber-700 tabular-nums mt-1">{formatINR(toCollect.total)}</div>
          <div className="text-sm text-slate-500 mt-1">
            From {toCollect.billCount} {toCollect.billCount === 1 ? "bill" : "bills"}, all dates, as of today.{" "}
            <Link href="/bills/pending" className="text-blue-700 hover:underline">
              Open Money to collect
            </Link>
          </div>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="text-sm text-slate-500">Deposits held</div>
          <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-1">{formatINR(deposits.total)}</div>
          <div className="text-sm text-slate-500 mt-1">
            To give back on {deposits.billCount} {deposits.billCount === 1 ? "bill" : "bills"}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl p-5 border border-slate-200 space-y-3">
        <h2 className="text-[15px] font-semibold text-slate-900">Bills · {inWords || "all dates"}</h2>

        <div className="overflow-x-auto">
          <table className="cards cards-tab w-full text-left text-sm min-w-[860px]">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-2.5 px-3 font-medium">Bill no.</th>
                <th className="py-2.5 px-3 font-medium">Date</th>
                {showCompany && <th className="py-2.5 px-3 font-medium">Company</th>}
                <th className="py-2.5 px-3 font-medium">Customer</th>
                <th className="py-2.5 px-3 font-medium text-right">Before GST</th>
                <th className="py-2.5 px-3 font-medium text-right">GST</th>
                <th className="py-2.5 px-3 font-medium text-right">Bill total</th>
                <th className="py-2.5 px-3 font-medium text-right">Money to collect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bills === null && !error ? (
                <tr>
                  <td colSpan={columns} className="py-8 text-center text-slate-500">
                    Loading…
                  </td>
                </tr>
              ) : shown.length === 0 ? (
                <tr>
                  <td colSpan={columns} className="py-8 text-center text-slate-500">
                    {inWords ? "No bills in these dates" : "No bills yet"}
                  </td>
                </tr>
              ) : (
                shown.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td data-label="Bill no." className="py-2 px-3 font-medium">
                      <Link href={`/bills/${b.id}`} className="text-blue-700 hover:underline">
                        {b.billNumber}
                      </Link>
                    </td>
                    <td data-label="Date" className="py-2 px-3 text-slate-600 whitespace-nowrap">{dateLabel(b.billDate)}</td>
                    {showCompany && <td data-label="Company" className="py-2 px-3 text-slate-700">{b.companySnapshot?.displayName}</td>}
                    <td className="card-title py-2 px-3 text-slate-900">{b.customerName}</td>
                    <td data-label="Before GST" className="py-2 px-3 text-right tabular-nums text-slate-700">{formatINR(b.taxableAmount)}</td>
                    <td data-label="GST" className="py-2 px-3 text-right tabular-nums text-slate-700">{formatINR(b.totalTax)}</td>
                    <td data-label="Bill total" className="card-side py-2 px-3 text-right tabular-nums font-medium text-slate-900">{formatINR(b.grandTotal)}</td>
                    <td data-label="Money to collect" className="py-2 px-3 text-right tabular-nums font-medium text-amber-700">
                      {Number(b.balanceDue) > 0.005 ? formatINR(b.balanceDue) : "–"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {shown.length > 0 && (
              <tfoot className="border-t border-slate-200 bg-slate-50/60 font-medium">
                <tr>
                  <td colSpan={showCompany ? 4 : 3} className="py-2.5 px-3 text-slate-700">
                    Total of {shown.length} {shown.length === 1 ? "bill" : "bills"}
                  </td>
                  <td data-label="Before GST" className="py-2.5 px-3 text-right tabular-nums">{formatINR(shownTaxable)}</td>
                  <td data-label="GST" className="py-2.5 px-3 text-right tabular-nums">{formatINR(shownTax)}</td>
                  <td data-label="Bill total" className="py-2.5 px-3 text-right tabular-nums text-slate-900">{formatINR(sales)}</td>
                  <td data-label="Money to collect" className="py-2.5 px-3 text-right tabular-nums text-amber-700">{formatINR(shownToCollect)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
