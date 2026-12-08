"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ClipboardList, Loader2, Plus, Search, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import type { Quotation } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";

const OPEN_STATUSES = new Set(["DRAFT", "ISSUED", "SENT", "ACCEPTED", "REQUIRES_REVISION"]);

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const formatDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}-${m}-${y}` : iso;
};

const formatTime = (t?: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

function DueBadge({ daysAway }: { daysAway: number }) {
  if (daysAway < 0)
    return <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-2xs font-semibold">{-daysAway}d overdue</span>;
  if (daysAway === 0)
    return <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-2xs font-semibold">Today</span>;
  if (daysAway === 1)
    return <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-2xs font-semibold">Tomorrow</span>;
  return <span className="text-2xs text-slate-500">in {daysAway} days</span>;
}

/**
 * Order List: quotations that are still open orders (not yet billed), soonest delivery first.
 * "Transfer to Bill Entry" turns the order into a bill, exactly like Convert to Bill on the quotation.
 */
export default function OrderListPage() {
  const router = useRouter();
  const { hasAnyPermission } = useAuth();
  const canTransfer = hasAnyPermission([...ROUTE_PERMISSIONS.quotationConvert]);

  const [orders, setOrders] = useState<Quotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showFuture, setShowFuture] = useState(true);

  const [transferOrder, setTransferOrder] = useState<Quotation | null>(null);
  const [advancePaid, setAdvancePaid] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/quotations", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load orders.");
        setOrders(Array.isArray(data) ? data.filter((q: Quotation) => OPEN_STATUSES.has(q.status) && !q.convertedBillId) : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const today = todayInIndia();

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders
      .map((o) => {
        const date = o.deliveryDate || o.rentalStartDate || o.quotationDate;
        return { order: o, date, daysAway: date ? daysBetween(today, date) : 9999 };
      })
      .filter(({ order, daysAway }) => {
        if (!showFuture && daysAway > 0) return false;
        if (!q) return true;
        return [order.quotationNumber, order.customerName, order.customerPhone, order.placeOfSupply, order.deliveryLocation, order.eventName]
          .some((v) => v && String(v).toLowerCase().includes(q));
      })
      .sort(
        (a, b) =>
          (a.date || "").localeCompare(b.date || "") ||
          (a.order.deliveryTime || "99:99").localeCompare(b.order.deliveryTime || "99:99")
      );
  }, [orders, search, showFuture, today]);

  const openTransfer = (o: Quotation) => {
    setTransferOrder(o);
    setAdvancePaid(o.advanceRequired || 0);
    setPaymentMethod("CASH");
    setTransferError(null);
  };

  const confirmTransfer = async () => {
    if (!transferOrder) return;
    setTransferring(true);
    setTransferError(null);
    try {
      const res = await fetch(`/api/quotations/${transferOrder.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ advancePaid, paymentMethod }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.bill?.id) throw new Error(data.error || "Could not transfer this order to a bill.");
      router.push(`/bills/${data.bill.id}`);
    } catch (e: any) {
      setTransferError(e.message);
      setTransferring(false);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-4 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-indigo-600" />
            Order List
          </h1>
          <p className="text-slate-500 mt-0.5">
            Open orders (quotations not yet billed), soonest delivery first. Transfer an order to Bill Entry when it is confirmed.
          </p>
        </div>
        <Link
          href="/quotations/create"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold self-start"
        >
          <Plus className="w-4 h-4" /> New Order / Quotation
        </Link>
      </div>

      <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order no, customer, mobile, place"
            className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-slate-700 font-medium">
          <input type="checkbox" checked={showFuture} onChange={(e) => setShowFuture(e.target.checked)} />
          Include upcoming deliveries
        </label>
        <span className="text-slate-500 sm:ml-auto">{rows.length} order(s)</span>
      </div>

      {error && <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{error}</div>}

      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-3">Delivery</th>
              <th className="py-2.5 px-3">Order No.</th>
              <th className="py-2.5 px-3">Customer</th>
              <th className="py-2.5 px-3">Place of Supply / Event</th>
              <th className="py-2.5 px-3">Rental Period</th>
              <th className="py-2.5 px-3 text-right">Amount</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading orders…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-slate-500">
                  No open orders{search ? " match your search" : ""}.
                </td>
              </tr>
            ) : (
              rows.map(({ order: o, date, daysAway }) => (
                <tr key={o.id} className={daysAway < 0 ? "bg-rose-50/40" : daysAway === 0 ? "bg-amber-50/40" : "hover:bg-slate-50"}>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="font-mono font-semibold text-slate-900">
                      {date ? formatDate(date) : "—"} {formatTime(o.deliveryTime)}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1">
                      <DueBadge daysAway={daysAway} />
                      {!o.deliveryDate && <span className="text-2xs text-slate-500">(rental start)</span>}
                    </div>
                  </td>
                  <td className="py-2 px-3">
                    <Link href={`/quotations/${o.id}`} className="font-mono font-semibold text-indigo-700 hover:underline">
                      {o.quotationNumber}
                    </Link>
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-semibold text-slate-900">{o.customerName}</div>
                    <div className="text-slate-500 font-mono">{o.customerPhone}</div>
                  </td>
                  <td className="py-2 px-3 max-w-[220px]">
                    <div className="text-slate-800 truncate">{o.placeOfSupply || o.deliveryLocation || "—"}</div>
                    {o.eventName && <div className="text-slate-500 truncate">{o.eventName}</div>}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap font-mono text-slate-700">
                    {formatDate(o.rentalStartDate)} → {formatDate(o.rentalEndDate)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">{formatINR(o.grandTotal)}</td>
                  <td className="py-2 px-3">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-2xs font-semibold">
                      {o.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {canTransfer ? (
                      <button
                        onClick={() => openTransfer(o)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" /> Transfer to Bill Entry
                      </button>
                    ) : (
                      <Link href={`/quotations/${o.id}`} className="text-indigo-700 font-semibold hover:underline">
                        View
                      </Link>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {transferOrder && (
        <div role="dialog" aria-modal="true" aria-label="Transfer to Bill Entry" className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Transfer to Bill Entry</h2>
                <p className="text-slate-500 mt-0.5">
                  Order <span className="font-mono font-semibold">{transferOrder.quotationNumber}</span> for {transferOrder.customerName},{" "}
                  {formatINR(transferOrder.grandTotal)}. A new bill is created with the same items, place of supply and delivery date.
                </p>
              </div>
              <button onClick={() => setTransferOrder(null)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Advance Paid (₹)</label>
                <NumberInput
                  min="0"
                  step="0.01"
                  value={advancePaid || ""}
                  onChange={(e) => setAdvancePaid(Number(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Payment Mode</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2"
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK_TRANSFER">Bank Transfer / NEFT</option>
                  <option value="UPI">UPI / GPay / PhonePe</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>

            {transferError && <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{transferError}</div>}

            <div className="flex justify-end gap-2">
              <button onClick={() => setTransferOrder(null)} className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
                Cancel
              </button>
              <button
                onClick={confirmTransfer}
                disabled={transferring}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-60"
              >
                {transferring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRightLeft className="w-3.5 h-3.5" />}
                {transferring ? "Creating bill…" : "Create Bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
