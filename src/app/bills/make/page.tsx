"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  Calendar,
  CreditCard,
  ExternalLink,
  Loader2,
  MapPin,
  Printer,
  Receipt,
  Search,
  User,
} from "lucide-react";
import type { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";

const BILL_STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: "Draft", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  ISSUED: { label: "Issued", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  ACTIVE: { label: "Issued", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  OUT_ON_RENT: { label: "Out on rent", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  PARTIALLY_RETURNED: { label: "Partly returned", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  RETURN_INSPECTION: { label: "Return check", cls: "bg-purple-50 text-purple-700 border-purple-200" },
  PENDING_SETTLEMENT: { label: "Pending settlement", cls: "bg-yellow-50 text-yellow-800 border-yellow-300" },
  CLOSED: { label: "Closed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  SETTLED: { label: "Settled", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  PAID: { label: "Paid", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  CANCELLED: { label: "Cancelled", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

function StatusBadge({ status }: { status: string }) {
  const s = BILL_STATUS[status] || { label: status, cls: "bg-slate-100 text-slate-700 border-slate-200" };
  return <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${s.cls}`}>{s.label}</span>;
}

/** "07:30" -> "7:30 AM" */
function formatTime12(value?: string | null): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value || "");
  if (!m) return value || "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

const norm = (v: unknown) => String(v ?? "").toLowerCase().trim();

/** Finds the one bill the typed text refers to: an exact bill number, a unique ending ("0001"), or a single match. */
function findBill(text: string, bills: Bill[]): Bill | null {
  const q = norm(text);
  if (!q) return null;
  const exact = bills.find((b) => norm(b.billNumber) === q);
  if (exact) return exact;
  const endings = bills.filter((b) => norm(b.billNumber).endsWith(q));
  if (endings.length === 1) return endings[0];
  const any = bills.filter((b) => norm(b.billNumber).includes(q));
  return any.length === 1 ? any[0] : null;
}

async function fetchBillDetail(id: string): Promise<Bill> {
  const res = await fetch(`/api/bills/${id}`, { credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not open this bill.");
  return data as Bill;
}

function MakeBill() {
  const searchParams = useSearchParams();
  const [initialNo] = useState(() => searchParams.get("no") || "");
  const { isSuperAdmin, hasPermission } = useAuth();

  const [bills, setBills] = useState<Bill[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState(initialNo);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const [selected, setSelected] = useState<Bill | null>(null);
  const [detailLoading, setDetailLoading] = useState(Boolean(initialNo));
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        return (Array.isArray(data) ? data : []) as Bill[];
      })
      .then(async (list) => {
        if (ignore) return;
        setBills(list);
        setListLoading(false);
        if (!initialNo) return;
        const match = findBill(initialNo, list);
        if (!match) {
          setDetailLoading(false);
          setDetailError(`No bill found with number "${initialNo}".`);
          return;
        }
        const full = await fetchBillDetail(match.id);
        if (ignore) return;
        setQuery(full.billNumber);
        setSelected(full);
        setDetailLoading(false);
      })
      .catch((e: Error) => {
        if (ignore) return;
        setListError(e.message);
        setListLoading(false);
        setDetailLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [initialNo]);

  const suggestions = useMemo(() => {
    const q = norm(query);
    if (!q) return [] as Bill[];
    const scored = bills
      .map((b) => {
        const no = norm(b.billNumber);
        let score = -1;
        if (no === q) score = 0;
        else if (no.endsWith(q)) score = 1;
        else if (no.includes(q)) score = 2;
        else if (norm(b.customerName).includes(q) || norm(b.customerPhone).includes(q)) score = 3;
        return { b, score };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || String(b.b.billDate).localeCompare(String(a.b.billDate)));
    return scored.slice(0, 8).map((x) => x.b);
  }, [bills, query]);

  const recentBills = useMemo(
    () =>
      [...bills]
        .sort((a, b) => String(b.createdAt || b.billDate).localeCompare(String(a.createdAt || a.billDate)))
        .slice(0, 8),
    [bills]
  );

  const openBill = async (bill: Bill) => {
    setQuery(bill.billNumber);
    setShowSuggestions(false);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const full = await fetchBillDetail(bill.id);
      setSelected(full);
      window.history.replaceState(null, "", `/bills/make?no=${encodeURIComponent(full.billNumber)}`);
    } catch (e: any) {
      setSelected(null);
      setDetailError(e.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const searchNow = () => {
    if (showSuggestions && suggestions[highlight]) {
      openBill(suggestions[highlight]);
      return;
    }
    const match = findBill(query, bills);
    if (match) {
      openBill(match);
    } else if (query.trim()) {
      setSelected(null);
      setShowSuggestions(true);
      setDetailError(
        suggestions.length > 1
          ? `Several bills match "${query.trim()}". Pick one from the list.`
          : `No bill found with number "${query.trim()}".`
      );
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      searchNow();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setShowSuggestions(true);
      setHighlight((h) => Math.min(h + 1, Math.max(suggestions.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
    }
  };

  const canRecordPayment = isSuperAdmin || hasPermission("payments:record");

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
          <Receipt className="w-5 h-5 text-indigo-600" />
          Make Bill
        </h1>
        <p className="text-xs text-slate-500 mt-1">Type the bill entry number to see the full bill, print it or take payment.</p>
      </div>

      {/* Bill number entry */}
      <div className="bg-white border border-slate-200 p-4 rounded-xl shadow-xs space-y-3">
        <label htmlFor="bill-entry-no" className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
          Bill Entry No.
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-slate-400 absolute left-3 top-3.5" />
            <input
              id="bill-entry-no"
              type="text"
              autoFocus
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
                setHighlight(0);
                setDetailError(null);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={onKeyDown}
              placeholder="e.g. TNS-2026-27/0001 or just 0001"
              role="combobox"
              aria-expanded={showSuggestions && suggestions.length > 0}
              aria-controls="bill-suggestions"
              className="w-full pl-11 pr-3 py-3 bg-white border-2 border-slate-300 focus:border-indigo-500 rounded-xl text-lg font-mono font-semibold text-slate-900 focus:outline-none"
            />
            {showSuggestions && suggestions.length > 0 && (
              <ul
                id="bill-suggestions"
                role="listbox"
                className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden text-xs"
              >
                {suggestions.map((b, i) => (
                  <li key={b.id} role="option" aria-selected={i === highlight}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => openBill(b)}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 ${
                        i === highlight ? "bg-indigo-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="font-mono font-bold text-slate-900">{b.billNumber}</span>
                        <span className="text-slate-500"> · {b.customerName}</span>
                        {b.customerPhone && <span className="text-slate-400"> · {b.customerPhone}</span>}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="text-slate-500 font-mono">{b.billDate}</span>
                        <StatusBadge status={b.status} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={searchNow}
            disabled={listLoading}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm disabled:opacity-60"
          >
            {listLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Show Bill
          </button>
        </div>

        {listError && <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">{listError}</div>}
        {detailError && (
          <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            {detailError}
          </div>
        )}

        {!selected && !detailLoading && recentBills.length > 0 && (
          <div className="text-xs">
            <div className="text-slate-500 font-semibold mb-1.5">Recent bills</div>
            <div className="flex flex-wrap gap-1.5">
              {recentBills.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => openBill(b)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 font-mono text-slate-700"
                  title={b.customerName}
                >
                  {b.billNumber}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {detailLoading && (
        <div className="p-8 text-center text-slate-500 text-sm flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Opening bill…
        </div>
      )}

      {selected && !detailLoading && <BillSummary bill={selected} canRecordPayment={canRecordPayment} />}
    </div>
  );
}

function BillSummary({ bill, canRecordPayment }: { bill: Bill; canRecordPayment: boolean }) {
  const isCancelled = bill.status === "CANCELLED";
  const notSentYet = !bill.totalDispatched && ["DRAFT", "ISSUED", "ACTIVE", "CANCELLED"].includes(String(bill.status));
  const lines = ((bill.items && bill.items.length > 0 ? bill.items : bill.documentLines) || []).filter(
    (l: any) => l.entryType !== "note"
  ) as any[];
  const paid = Number(bill.amountPaid ?? (bill as any).paidAmount ?? 0);
  const balance = Number(bill.balanceDue ?? 0);

  const qty = (l: any) => {
    if (notSentYet) return { sent: 0, good: 0, damaged: 0, missing: 0, out: 0 };
    const sent = Number(l.dispatchedQuantity ?? l.quantity ?? 0);
    const good = Number(l.quantityReturnedGood ?? l.returnedGoodQuantity ?? 0);
    const damaged = Number(l.quantityDamaged ?? 0);
    const missing = Number(l.quantityMissing ?? 0);
    const out = Math.max(0, sent - good - damaged - missing);
    return { sent, good, damaged, missing, out };
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold font-mono text-slate-900">{bill.billNumber}</h2>
            <StatusBadge status={bill.status} />
            {bill.isOverdue && !isCancelled && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold border bg-rose-50 text-rose-700 border-rose-200">
                Overdue
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            Bill date <span className="font-mono text-slate-700">{bill.billDate}</span>
            {bill.companySnapshot?.displayName ? ` · ${bill.companySnapshot.displayName}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link
            href={`/bills/${bill.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open bill
          </Link>
          <a
            href={`/api/documents/bill/${bill.id}/pdf`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300"
          >
            <Printer className="w-3.5 h-3.5" /> Print final bill
          </a>
          {canRecordPayment && !isCancelled && balance > 0 && (
            <Link
              href={`/bills/${bill.id}#payments`}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
            >
              <CreditCard className="w-3.5 h-3.5" /> Record payment
            </Link>
          )}
        </div>
      </div>

      {isCancelled && (
        <div className="mx-4 mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 flex items-start gap-2">
          <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">This bill is cancelled.</div>
            <div>
              Reason: {bill.cancelReason || "not recorded"}
              {bill.cancelledBy ? ` · by ${bill.cancelledBy}` : ""}
              {bill.cancelledAt ? ` · ${new Date(bill.cancelledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}
            </div>
          </div>
        </div>
      )}

      {/* Details */}
      <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
          <div className="text-slate-400 font-medium flex items-center gap-1">
            <User className="w-3.5 h-3.5" /> Customer
          </div>
          <div className="text-sm font-bold text-slate-900 mt-1">{bill.customerName}</div>
          {bill.customerPhone && <div className="text-slate-600 font-mono">{bill.customerPhone}</div>}
          {bill.customerAddress && <div className="text-slate-400 text-[11px] mt-0.5">{bill.customerAddress}</div>}
        </div>
        <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
          <div className="text-slate-400 font-medium flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5" /> Place of Supply
          </div>
          <div className="font-semibold text-slate-900 mt-1">{bill.placeOfSupply || "—"}</div>
          <div className="text-slate-500 mt-0.5">State: {bill.supplyState || "Same state as company"}</div>
        </div>
        <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
          <div className="text-slate-400 font-medium flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5" /> Delivery
          </div>
          <div className="font-semibold text-slate-900 mt-1 font-mono">{bill.deliveryDate || "—"}</div>
          {bill.deliveryTime && <div className="text-slate-600">at {formatTime12(bill.deliveryTime)}</div>}
        </div>
        <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
          <div className="text-slate-400 font-medium">Rental period</div>
          <div className="font-mono text-slate-900 mt-1">
            {bill.rentalStartDate || "—"} → {bill.rentalEndDate || bill.expectedReturnDate || "—"}
          </div>
          <div className="text-slate-500 mt-0.5">
            {bill.rentalDays ? `${bill.rentalDays} day(s)` : ""}
            {bill.actualReturnDate ? ` · returned ${bill.actualReturnDate}` : ""}
          </div>
        </div>
      </div>

      {/* Items */}
      <div className="px-4 pb-4">
        {notSentYet && !isCancelled && <div className="text-[11px] text-slate-500 mb-1.5">Goods have not been sent out yet.</div>}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 px-3">Item</th>
                <th className="py-2 px-3 text-right">Qty</th>
                <th className="py-2 px-3 text-right">Days</th>
                <th className="py-2 px-3 text-right">Rate</th>
                <th className="py-2 px-3 text-right">Amount</th>
                <th className="py-2 px-3 text-right">Sent</th>
                <th className="py-2 px-3 text-right">Returned</th>
                <th className="py-2 px-3 text-right">Damaged</th>
                <th className="py-2 px-3 text-right">Missing</th>
                <th className="py-2 px-3 text-right">Still out</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-4 text-center text-slate-400">
                    No items on this bill.
                  </td>
                </tr>
              )}
              {lines.map((l) => {
                const q = qty(l);
                return (
                  <tr key={l.id}>
                    <td className="py-2 px-3 font-semibold text-slate-800">
                      {l.itemName}
                      {l.sizeSpec ? <span className="text-slate-400 font-normal"> ({l.sizeSpec})</span> : null}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">{l.quantity}</td>
                    <td className="py-2 px-3 text-right font-mono">{l.days ?? "—"}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(Number(l.unitPrice || 0))}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatINR(Number(l.amount || 0))}</td>
                    <td className="py-2 px-3 text-right font-mono">{q.sent}</td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-700">{q.good}</td>
                    <td className={`py-2 px-3 text-right font-mono ${q.damaged ? "text-amber-700 font-bold" : ""}`}>{q.damaged}</td>
                    <td className={`py-2 px-3 text-right font-mono ${q.missing ? "text-rose-700 font-bold" : ""}`}>{q.missing}</td>
                    <td className={`py-2 px-3 text-right font-mono ${q.out ? "text-indigo-700 font-bold" : ""}`}>{q.out}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Totals */}
      <div className="px-4 pb-4 flex justify-end">
        <dl className="w-full sm:w-80 text-xs space-y-1">
          <div className="flex justify-between">
            <dt className="text-slate-500">Taxable amount</dt>
            <dd className="font-mono">{formatINR(Number(bill.taxableAmount ?? bill.subtotal ?? 0))}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">GST</dt>
            <dd className="font-mono">{formatINR(Number(bill.totalTax ?? 0))}</dd>
          </div>
          <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-1">
            <dt>Grand total</dt>
            <dd className="font-mono">{formatINR(Number(bill.grandTotal ?? 0))}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Paid</dt>
            <dd className="font-mono text-emerald-700">{formatINR(paid)}</dd>
          </div>
          <div className={`flex justify-between text-sm font-bold ${balance > 0 ? "text-rose-700" : "text-emerald-700"}`}>
            <dt>Balance</dt>
            <dd className="font-mono">{formatINR(balance)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

export default function MakeBillPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-500 text-sm">Loading…</div>}>
      <MakeBill />
    </Suspense>
  );
}
