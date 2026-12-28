"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download, Loader2, Printer, Search } from "lucide-react";
import type { Bill } from "@/lib/types";
import type { FinancialYear } from "@/lib/types/modules";
import { formatINR } from "@/lib/calculations/financial";
import { formatDate } from "@/components/makebill/shared";

const FINISHED = ["CLOSED", "SETTLED", "PAID"];
// Every finished bill is just "Finished" (the money column shows what is still unpaid, if anything)
const STATUS_LABEL: Record<string, string> = { CLOSED: "Finished", SETTLED: "Finished", PAID: "Finished" };
const todayIndia = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export default function FinishedBillsPage() {
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [yearId, setYearId] = useState("ALL");

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        if (!ignore) setBills((Array.isArray(data) ? data : []).filter((b: Bill) => FINISHED.includes(String(b.status))));
      })
      .catch((e: Error) => !ignore && setError(e.message));
    fetch("/api/financial-years", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => !ignore && Array.isArray(data) && setYears(data))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fy = years.find((y) => y.id === yearId);
    return (bills || [])
      .filter((b) => {
        if (q) {
          const hay = `${b.billNumber} ${b.customerName} ${b.customerPhone || ""} ${b.placeOfSupply || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (fromDate && String(b.billDate) < fromDate) return false;
        if (toDate && String(b.billDate) > toDate) return false;
        if (fy) {
          const inYear = b.financialYearId
            ? b.financialYearId === fy.id
            : String(b.billDate) >= fy.startDate && String(b.billDate) <= fy.endDate;
          if (!inYear) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.billDate).localeCompare(String(a.billDate)) || String(b.billNumber).localeCompare(String(a.billNumber)));
  }, [bills, years, search, fromDate, toDate, yearId]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, b) => {
          acc.grand += Number(b.grandTotal || 0);
          acc.collected += Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
          acc.balance += Number(b.balanceDue || 0);
          return acc;
        },
        { grand: 0, collected: 0, balance: 0 }
      ),
    [filtered]
  );

  const clearFilters = () => {
    setSearch("");
    setFromDate("");
    setToDate("");
    setYearId("ALL");
  };

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
          Finished bills
        </h1>
        <p className="text-xs text-slate-500 mt-1">Bills that are closed, settled or fully paid.</p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto] gap-3 items-end text-xs">
        <label className="block">
          <span className="text-slate-500 font-semibold">Search</span>
          <div className="relative mt-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Bill no., customer, phone or place"
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
        </label>
        <label className="block">
          <span className="text-slate-500 font-semibold">From</span>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="mt-1 w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 font-mono" />
        </label>
        <label className="block">
          <span className="text-slate-500 font-semibold">To</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="mt-1 w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 font-mono" />
        </label>
        <label className="block">
          <span className="text-slate-500 font-semibold">Financial year</span>
          <select value={yearId} onChange={(e) => setYearId(e.target.value)} className="mt-1 w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900">
            <option value="ALL">All years</option>
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label}
                {/* The year that has today's date in it */}
                {todayIndia >= String(y.startDate).slice(0, 10) && todayIndia <= String(y.endDate).slice(0, 10) ? " (this year)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={clearFilters} className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700">
          Clear
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Bills</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{filtered.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Grand total</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{formatINR(totals.grand)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Collected</div>
          <div className="text-lg font-semibold text-emerald-700 font-mono">{formatINR(totals.collected)}</div>
          {totals.balance > 0 && <div className="text-xs text-rose-700">Still due: {formatINR(totals.balance)}</div>}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs">{error}</div>
        ) : !bills ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Bill date</th>
                  <th className="py-2.5 px-3">Returned on</th>
                  <th className="py-2.5 px-3 text-right">Grand total</th>
                  <th className="py-2.5 px-3 text-right">Collected</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Print</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      {bills.length === 0 ? "No finished bills yet." : "No finished bills match these filters."}
                    </td>
                  </tr>
                )}
                {filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/60">
                    <td data-label="Bill No." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                      <Link href={`/bills/${b.id}`} className="text-indigo-700 hover:underline">
                        {b.billNumber}
                      </Link>
                    </td>
                    <td className="card-title py-2 px-3">
                      <div className="font-semibold text-slate-800">{b.customerName}</div>
                      {b.customerPhone && <div className="text-2xs text-slate-500 font-mono">{b.customerPhone}</div>}
                    </td>
                    <td data-label="Bill date" className="py-2 px-3 whitespace-nowrap">{formatDate(b.billDate)}</td>
                    <td data-label="Returned on" className="py-2 px-3 whitespace-nowrap">{formatDate(b.actualReturnDate)}</td>
                    <td data-label="Grand total" className="card-side py-2 px-3 text-right font-mono">{formatINR(Number(b.grandTotal || 0))}</td>
                    <td data-label="Collected" className="py-2 px-3 text-right font-mono text-emerald-700">{formatINR(Number(b.amountPaid || 0) + Number(b.advancePaid || 0))}</td>
                    <td data-label="Balance" className={`py-2 px-3 text-right font-mono ${Number(b.balanceDue || 0) > 0 ? "text-rose-700 font-semibold" : ""}`}>
                      {formatINR(Number(b.balanceDue || 0))}
                    </td>
                    <td data-label="Status" className="py-2 px-3">
                      <span className="pill pill-green">
                        {STATUS_LABEL[String(b.status)] || b.status}
                      </span>
                    </td>
                    <td className="card-actions py-2 px-3 text-right">
                      <a
                        href={`/api/documents/bill/${b.id}/pdf`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300"
                        aria-label={`Print bill ${b.billNumber}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href={`/api/documents/bill/${b.id}/pdf?download=1`}
                        download
                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300"
                        aria-label={`Download bill ${b.billNumber}`}
                        title="Download bill"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
