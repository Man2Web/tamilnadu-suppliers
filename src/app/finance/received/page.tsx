"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Printer, Search } from "lucide-react";
import type { Bill, Payment } from "@/lib/types";
import { PAID_BY, PAYMENT_FOR, isGivenBack } from "@/lib/books/paymentLabels";
import { OwnerOnly, dateLabel, fieldCls, primaryBtn, rupees, secondaryBtn } from "@/components/books/ui";
import { usePeriod } from "@/components/books/Period";
import { useCompany } from "@/components/company/CompanyContext";
import { CompanyPicker, useReportCompany } from "@/components/reports/ReportParts";
import DownloadExcel from "@/components/ui/DownloadExcel";

// ============================================================================
// Payments received: every receipt, not only the latest ones. The accounts person
// picks the dates, sees how much came as cash, UPI or bank, and saves it to Excel.
// ============================================================================

const SHOW = 100;

function ReceivedScreen() {
  const { all, setAll, chosen } = useReportCompany();
  const { companies } = useCompany();
  const dates = usePeriod("today", ["today", "yesterday", "month", "last-month", "year", "last-year", "all", "custom"]);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [billNo, setBillNo] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [method, setMethod] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(SHOW);

  useEffect(() => {
    let gone = false;
    const read = async (url: string) => {
      const res = await fetch(url, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Could not load the payments. Please try again.");
      return Array.isArray(body) ? body : [];
    };
    const of = all ? "?companyId=all" : "";
    Promise.all([read(`/api/finance/payments${of}`), read(`/api/bills${of}`)])
      .then(([p, b]: [Payment[], Bill[]]) => {
        if (gone) return;
        setBillNo(new Map(b.map((x) => [x.id, x.billNumber])));
        setPayments(p);
      })
      .catch((e: Error) => !gone && setError(e.message));
    return () => {
      gone = true;
    };
  }, [all]);

  const companyName = useMemo(() => new Map(companies.map((c) => [c.id, c.name])), [companies]);
  const numberOf = (p: Payment) => (p.billId && billNo.get(p.billId)) || "";

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (payments || [])
      .filter((p) => dates.covers(p.paymentDate) && (!method || p.paymentMethod === method))
      .filter((p) => !q || [p.paymentNumber, p.customerName, p.referenceNumber, p.billId && billNo.get(p.billId), String(p.amount)].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.createdAt.localeCompare(a.createdAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payments, billNo, search, method, dates.range]);

  // A payment that was taken back is listed but never counted. TDS is not money in the shop's hands.
  const counted = shown.filter((p) => !p.isReversed);
  const sum = (list: Payment[]) => list.reduce((s, p) => s + Number(p.amount || 0), 0);
  const moneyIn = counted.filter((p) => !isGivenBack(p.paymentType) && p.paymentType !== "TDS");
  const givenBack = counted.filter((p) => isGivenBack(p.paymentType));
  const tds = counted.filter((p) => p.paymentType === "TDS");
  const byMethod = Object.keys(PAID_BY)
    .map((k) => ({ key: k, label: PAID_BY[k], total: sum(moneyIn.filter((p) => p.paymentMethod === k)) }))
    .filter((m) => m.total > 0.005);
  const manyCompanies = all;
  const signed = (p: Payment) => (p.isReversed ? 0 : isGivenBack(p.paymentType) ? -Number(p.amount) : Number(p.amount));

  const figures = [
    { label: "Money received", value: sum(moneyIn), strong: true },
    ...byMethod.map((m) => ({ label: m.label, value: m.total, strong: false })),
    ...(givenBack.length ? [{ label: "Given back to customers", value: -sum(givenBack), strong: false }] : []),
    ...(tds.length ? [{ label: "TDS held by customers", value: sum(tds), strong: false }] : []),
  ];

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Payments received{chosen ? ` – ${chosen.name}` : ""}</h1>
          <p className="mt-1 text-base text-slate-500">{dates.label}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!payments}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
          <DownloadExcel
            file={`Payments received ${dates.label}`}
            disabled={!shown.length}
            className={secondaryBtn}
            sheets={() => [
              {
                name: "Payments received",
                about: [all ? "All companies" : chosen?.name || "", dates.label],
                rows: shown,
                columns: [
                  { label: "Receipt no.", value: (p: Payment) => p.paymentNumber },
                  { label: "Date", type: "date", value: (p: Payment) => p.paymentDate },
                  { label: "Customer", width: 30, value: (p: Payment) => p.customerName },
                  { label: "Bill no.", value: numberOf },
                  { label: "Company", width: 26, value: (p: Payment) => companyName.get(p.companyId) },
                  { label: "For", value: (p: Payment) => PAYMENT_FOR[p.paymentType] || p.paymentType },
                  { label: "Paid by", width: 14, value: (p: Payment) => (p.paymentType === "TDS" ? "TDS" : PAID_BY[p.paymentMethod] || p.paymentMethod) },
                  { label: "Reference", value: (p: Payment) => p.referenceNumber },
                  { label: "Amount received", type: "money", value: (p: Payment) => (p.paymentType === "TDS" ? null : signed(p)) },
                  { label: "TDS", type: "money", value: (p: Payment) => (p.paymentType === "TDS" ? signed(p) : null) },
                  { label: "Remarks", width: 30, value: (p: Payment) => (p.isReversed ? `Taken back: ${p.reversalReason || ""} (${rupees(Number(p.amount))}, not counted)` : p.notes) },
                ],
              },
            ]}
          />
          <Link href="/finance/payments" className={primaryBtn}>
            Take payment
          </Link>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {dates.picker}
        <select aria-label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
          <option value="">Cash, UPI and all</option>
          {Object.entries(PAID_BY).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <CompanyPicker all={all} onChange={setAll} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
        <label className="relative flex-1 min-w-48 max-w-sm">
          <span className="sr-only">Search</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer, bill or receipt no." className={`${fieldCls} h-10 pl-9 text-sm`} />
        </label>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{error}</div>}
      {!payments && !error && <p className="py-12 text-center text-base text-slate-500">Loading payments…</p>}

      {payments && (
        <>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {figures.map((f) => (
              <div key={f.label} className="rounded-xl bg-white border border-slate-200 px-5 py-4">
                <dt className="text-sm text-slate-500">{f.label}</dt>
                <dd className={`mt-1 tabular-nums font-semibold ${f.strong ? "text-2xl" : "text-xl"} text-slate-900`}>{rupees(f.value)}</dd>
              </div>
            ))}
          </dl>

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
            {shown.length === 0 ? (
              <p className="px-5 py-12 text-center text-base text-slate-500">No payments in these dates</p>
            ) : (
              <table className="cards cards-tab w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Customer</th>
                    <th className="py-3 px-4 font-medium">Bill no.</th>
                    {manyCompanies && <th className="py-3 px-4 font-medium">Company</th>}
                    <th className="py-3 px-4 font-medium">For</th>
                    <th className="py-3 px-4 font-medium">Paid by</th>
                    <th className="py-3 px-4 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((p) => (
                    <tr key={p.id} className="border-b border-slate-100 last:border-b-0">
                      <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-900">
                        {dateLabel(p.paymentDate)}
                        <span className="block text-xs text-slate-500">{p.paymentNumber}</span>
                      </td>
                      <td className="card-title py-3 px-4 text-slate-900">{p.customerName}</td>
                      <td data-label="Bill no." className="py-3 px-4">
                        {p.billId ? (
                          <Link href={`/bills/${p.billId}#payments`} className="text-blue-700 hover:underline">
                            {numberOf(p) || "Open bill"}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      {manyCompanies && <td data-label="Company" className="py-3 px-4 text-slate-700">{companyName.get(p.companyId) || "—"}</td>}
                      <td data-label="For" className="py-3 px-4 text-slate-700">
                        {PAYMENT_FOR[p.paymentType] || p.paymentType}
                        {p.isReversed && <span className="block text-xs text-rose-700">Taken back, not counted{p.reversalReason ? `: ${p.reversalReason}` : ""}</span>}
                      </td>
                      <td data-label="Paid by" className="py-3 px-4 text-slate-700">
                        {p.paymentType === "TDS" ? "TDS" : PAID_BY[p.paymentMethod] || p.paymentMethod}
                        {p.referenceNumber && <span className="block text-xs text-slate-500">{p.referenceNumber}</span>}
                      </td>
                      <td data-label="Amount" className={`card-side py-3 px-4 text-right tabular-nums font-medium whitespace-nowrap ${p.isReversed ? "line-through text-slate-500" : "text-slate-900"}`}>
                        {rupees(isGivenBack(p.paymentType) ? -Number(p.amount) : Number(p.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {shown.length > limit && (
            <button type="button" onClick={() => setLimit((n) => n + SHOW * 2)} className={`${secondaryBtn} self-center print:hidden`}>
              Show more ({shown.length - limit} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}

export default function PaymentsReceivedPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading payments…</p>}>
        <ReceivedScreen />
      </Suspense>
    </OwnerOnly>
  );
}
