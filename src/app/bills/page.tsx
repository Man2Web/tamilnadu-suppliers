"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MessageCircle, Printer } from "lucide-react";
import WhatsAppSendDialog from "@/components/WhatsAppSendDialog";
import { iconBtn, ListSearch, ListTabs, rowOpens, ShowMore } from "@/components/documents/ListParts";
import { formatDate, formatDateTime, todayISO } from "@/components/makebill/shared";
import { invoiceStage, invoiceStageInfo } from "@/lib/books/invoiceStatus";
import { formatINR } from "@/lib/calculations/financial";
import { billDatesNow } from "@/lib/billEdit";
import { StatusPill } from "@/lib/statusLabels";
import type { Bill } from "@/lib/types";
import type { FinancialYear } from "@/lib/types/modules";

const DONE = ["CLOSED", "SETTLED", "PAID"];
const is = (b: Bill, ...s: string[]) => s.includes(String(b.status));

// One list for every bill. The tabs follow the job: booked, goods out, goods back, money, finished.
const TABS: { key: string; label: string; test: (b: Bill) => boolean; counted?: boolean; empty: string }[] = [
  { key: "open", label: "Open bills", test: (b) => !is(b, "CANCELLED", ...DONE), counted: true, empty: "No open bills." },
  { key: "booked", label: "To send", test: (b) => is(b, "DRAFT", "ISSUED", "ACTIVE"), counted: true, empty: "No bill is waiting for goods to be sent." },
  { key: "out", label: "Goods out", test: (b) => is(b, "OUT_ON_RENT", "PARTIALLY_RETURNED"), counted: true, empty: "No goods are out." },
  { key: "back", label: "Goods back", test: (b) => is(b, "PENDING_SETTLEMENT", "RETURN_INSPECTION"), counted: true, empty: "No bill is waiting to be finished." },
  { key: "to-pay", label: "Money to collect", test: (b) => !is(b, "CANCELLED") && Number(b.balanceDue || 0) > 0.005, counted: true, empty: "No money to collect." },
  { key: "finished", label: "Finished", test: (b) => is(b, ...DONE), empty: "No finished bills yet." },
  { key: "cancelled", label: "Cancelled", test: (b) => is(b, "CANCELLED"), empty: "No bill has been cancelled." },
  { key: "all", label: "All", test: () => true, empty: "No bills yet." },
];
const OLD = ["finished", "cancelled", "all"];
const paidOf = (b: Bill) => Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
const boxCls = "h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900";

function BillsList() {
  const router = useRouter();
  const address = useSearchParams();
  const show = address.get("show") || "open";
  const tab = TABS.find((t) => t.key === show) || TABS[0];
  const [bills, setBills] = useState<Bill[] | null>(null);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(address.get("find") || "");
  const [yearId, setYearId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(100);
  const [sending, setSending] = useState<Bill | null>(null);
  const today = todayISO();

  useEffect(() => {
    let on = true;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(data)) throw new Error(data?.error || "Could not load the bills. Check the internet and try again.");
        if (on) setBills(data);
      })
      .catch((e: Error) => on && setError(e.message));
    fetch("/api/financial-years", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((d) => on && Array.isArray(d) && setYears(d))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);

  const words = search.trim().toLowerCase();
  const found = useMemo(() => {
    const year = years.find((y) => y.id === yearId);
    const dated = OLD.includes(tab.key);
    return (bills || []).filter((b) => {
      if (words && !`${b.billNumber} ${b.customerName} ${b.customerPhone || ""} ${b.placeOfSupply || ""} ${b.eventName || ""} ${b.cancelReason || ""}`.toLowerCase().includes(words)) return false;
      if (!dated) return true;
      const date = String(b.billDate).slice(0, 10);
      if (from && date < from) return false;
      if (to && date > to) return false;
      return !year || (b.financialYearId ? b.financialYearId === year.id : date >= year.startDate && date <= year.endDate);
    });
  }, [bills, years, words, yearId, from, to, tab.key]);
  const rows = useMemo(() => {
    const list = found.filter(tab.test);
    // Finished and cancelled: the newest first. The rest keep the order of the server (newest bill first)
    if (tab.key === "cancelled") return [...list].sort((a, b) => String(b.cancelledAt || "").localeCompare(String(a.cancelledAt || "")));
    return list;
  }, [found, tab]);
  const elsewhere = words ? found.length - rows.length : 0;
  const cancelledTab = tab.key === "cancelled";
  const total = rows.reduce((s, b) => s + Number(b.grandTotal || 0), 0);
  const due = rows.reduce((s, b) => s + (is(b, "CANCELLED") ? 0 : Number(b.balanceDue || 0)), 0);

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-12">
      <h1>Bills</h1>
      <ListTabs label="Which bills" base="/bills" now={tab.key} tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: t.counted ? (bills || []).filter(t.test).length : undefined }))} />

      <div className="flex flex-wrap items-center gap-3">
        <ListSearch value={search} onChange={setSearch} placeholder="Bill no., customer, phone or hall" />
        {OLD.includes(tab.key) && (
          <>
            <select aria-label="Year" value={yearId} onChange={(e) => setYearId(e.target.value)} className={boxCls}>
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y.id} value={y.id}>{y.label}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-base text-slate-700">
              From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={boxCls} />
            </label>
            <label className="flex items-center gap-2 text-base text-slate-700">
              To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={boxCls} />
            </label>
          </>
        )}
      </div>

      {bills && rows.length > 0 && (
        <p className="text-base text-slate-700 tabular-nums">
          {rows.length} {rows.length === 1 ? "bill" : "bills"} · Total {formatINR(total)}
          {!cancelledTab && due > 0.005 && <span className="text-rose-700"> · {formatINR(due)} to collect</span>}
        </p>
      )}
      {elsewhere > 0 && (
        <p className="text-base">
          <Link href="/bills?show=all" scroll={false} className="font-medium text-blue-700 underline underline-offset-4">
            {elsewhere} more {elsewhere === 1 ? "bill" : "bills"} with these words in the other lists
          </Link>
        </p>
      )}

      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        {error ? (
          <p role="alert" className="p-8 text-center text-base text-rose-700">{error}</p>
        ) : !bills ? (
          <p role="status" className="p-8 text-center text-base text-slate-600">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-base text-slate-600">{words || from || to || yearId ? "No bills found." : tab.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-left text-base">
              <thead>
                <tr className="border-b border-slate-200 text-sm">
                  <th className="py-2.5 px-4 font-medium">Bill no.</th>
                  <th className="py-2.5 px-3 font-medium">Customer</th>
                  <th className="py-2.5 px-3 font-medium">{cancelledTab ? "Cancelled" : "Function date"}</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total</th>
                  {cancelledTab ? <th className="py-2.5 px-3 font-medium">Why</th> : <th className="py-2.5 px-3 font-medium text-right">To pay</th>}
                  {!cancelledTab && <th className="py-2.5 px-3 font-medium">Status</th>}
                  <th className="py-2.5 px-4"><span className="sr-only">Print or send</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, limit).map((b) => {
                  const dates = billDatesNow(b);
                  const stage = invoiceStageInfo(invoiceStage(b, today));
                  const back = tab.key === "finished" ? b.actualReturnDate : b.expectedReturnDate;
                  const pills = (
                    <>
                      <StatusPill status={b.status} />
                      {!is(b, "CANCELLED") && stage.label !== "Paid" && <span title={stage.hint} className={`pill ${stage.badge}`}>{stage.label}</span>}
                    </>
                  );
                  return (
                    <tr key={b.id} onClick={rowOpens(() => router.push(`/bills/${b.id}`))} className="hover:bg-slate-50 cursor-pointer align-top">
                      <td data-label="Bill no." className="card-hide py-2.5 px-4 whitespace-nowrap">
                        <Link href={`/bills/${b.id}`} className="doc-no font-medium text-blue-700 hover:underline">{b.billNumber}</Link>
                        <div className="text-sm text-slate-600">{formatDate(b.billDate)}</div>
                      </td>
                      <td className="card-title py-2.5 px-3">
                        <div className="font-medium text-slate-900">{b.customerName}</div>
                        <div className="text-sm font-normal text-slate-600">{[b.customerPhone, b.placeOfSupply || b.deliveryLocation].filter(Boolean).join(" · ")}</div>
                        <div className="xl:hidden text-sm font-normal text-slate-600">
                          <Link href={`/bills/${b.id}`} className="doc-no font-medium text-blue-700">{b.billNumber}</Link>
                        </div>
                      </td>
                      {cancelledTab ? (
                        <td data-label="Cancelled" className="py-2.5 px-3">
                          {formatDateTime(b.cancelledAt)}
                          {b.cancelledBy && <div className="text-sm text-slate-600">{b.cancelledBy}</div>}
                        </td>
                      ) : (
                        <td data-label="Function date" className="py-2.5 px-3 whitespace-nowrap">
                          {formatDate(dates.from)}
                          {back && !is(b, "CANCELLED") && (
                            <div className={`text-sm ${b.isOverdue ? "text-rose-700 font-medium" : "text-slate-600"}`}>
                              {tab.key === "finished" || is(b, ...DONE) ? "Came back" : b.isOverdue ? "Late, due" : "Back by"} {formatDate(back)}
                            </div>
                          )}
                        </td>
                      )}
                      <td data-label="Total" className="card-side py-2.5 px-3 text-right tabular-nums">
                        {formatINR(b.grandTotal)}
                        {!is(b, "CANCELLED") && (
                          <div className={`xl:hidden text-sm font-medium ${Number(b.balanceDue) > 0.005 ? "text-rose-700" : "text-emerald-700"}`}>
                            {Number(b.balanceDue) > 0.005 ? `${formatINR(b.balanceDue)} to pay` : "Paid"}
                          </div>
                        )}
                      </td>
                      {cancelledTab ? (
                        <td data-label="Why" className="py-2.5 px-3 min-w-48">{b.cancelReason || "No reason was typed"}</td>
                      ) : (
                        <td data-label="To pay" className={`card-hide py-2.5 px-3 text-right tabular-nums ${Number(b.balanceDue) > 0.005 && !is(b, "CANCELLED") ? "text-rose-700 font-medium" : "text-slate-600"}`}>
                          {is(b, "CANCELLED") ? "" : Number(b.balanceDue) > 0.005 ? formatINR(b.balanceDue) : "Paid"}
                          {Number(b.balanceDue) > 0.005 && paidOf(b) > 0 && !is(b, "CANCELLED") && <div className="text-sm font-normal text-slate-600">Paid {formatINR(paidOf(b))}</div>}
                        </td>
                      )}
                      {!cancelledTab && (
                        <td data-label="Status" className="card-hide py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">{pills}</div>
                        </td>
                      )}
                      <td className="card-actions py-1.5 px-4">
                        {/* On cards the status sits on the same line as the buttons */}
                        <div className="block"><div className="flex items-center justify-end">
                          {!cancelledTab && <span className="xl:hidden mr-auto flex flex-wrap items-center gap-1.5">{pills}</span>}
                          <a href={`/api/documents/bill/${b.id}/pdf`} target="_blank" rel="noreferrer" title="Print bill" aria-label={`Print bill ${b.billNumber}`} className={iconBtn}>
                            <Printer className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                          </a>
                          {!cancelledTab && (
                            <button type="button" onClick={() => setSending(b)} title="Send on WhatsApp" aria-label={`Send bill ${b.billNumber} on WhatsApp`} className={iconBtn}>
                              <MessageCircle className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                            </button>
                          )}
                        </div></div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ShowMore shown={limit} total={rows.length} onMore={() => setLimit((n) => n + 200)} />
      </div>

      {sending && (
        <WhatsAppSendDialog documentType="BILL" documentId={sending.id} documentNumber={sending.billNumber} customerName={sending.customerName} defaultPhone={sending.customerPhone} onClose={() => setSending(null)} />
      )}
    </div>
  );
}

export default function BillsPage() {
  // The chosen tab is read from the address, which is only known in the browser
  return (
    <Suspense fallback={<p role="status" className="p-8 text-center text-base text-slate-600">Loading…</p>}>
      <BillsList />
    </Suspense>
  );
}
