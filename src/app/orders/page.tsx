"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Loader2, Plus, Search, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import type { Quotation } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { StatusPill } from "@/lib/statusLabels";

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
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

function DueBadge({ daysAway }: { daysAway: number }) {
  if (daysAway < 0)
    return <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-medium">{-daysAway} day{daysAway === -1 ? "" : "s"} late</span>;
  if (daysAway === 0)
    return <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium">Today</span>;
  if (daysAway === 1)
    return <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-xs font-medium">Tomorrow</span>;
  return <span className="text-xs text-slate-500">In {daysAway} days</span>;
}

/**
 * Order List: quotations that are still open orders (not yet billed), soonest delivery first.
 * "Customer OK'd" records the customer's agreement; only then "Make bill" turns the order into a bill,
 * exactly like Make bill on the quotation.
 */
export default function OrderListPage() {
  const router = useRouter();
  const { hasAnyPermission } = useAuth();
  const canTransfer = hasAnyPermission([...ROUTE_PERMISSIONS.quotationConvert]);
  const canMarkOk = hasAnyPermission([...ROUTE_PERMISSIONS.quotationEdit]);
  const [markingId, setMarkingId] = useState<string | null>(null);

  // The customer agreed: only an OK'd order (quotation) can become a bill.
  const markOk = async (o: Quotation) => {
    setMarkingId(o.id);
    try {
      const res = await fetch(`/api/quotations/${o.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: "ACCEPTED" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not mark it as OK'd.");
      setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, ...(data.quotation || {}), status: "ACCEPTED" } : x)));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not mark it as OK'd.");
    } finally {
      setMarkingId(null);
    }
  };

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
    setAdvancePaid(0);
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
      if (!res.ok || !data?.bill?.id) throw new Error(data.error || "Could not make the bill.");
      router.push(`/bills/${data.bill.id}`);
    } catch (e: any) {
      setTransferError(e.message);
      setTransferring(false);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 text-sm pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Order list</h1>
          <p className="text-sm text-slate-600 mt-1">
            Orders not billed yet, nearest delivery first. When the customer agrees, press &ldquo;Customer OK&apos;d&rdquo;. Then press &ldquo;Make bill&rdquo;.
          </p>
        </div>
        <Link
          href="/quotations/create"
          className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium self-start transition-colors"
        >
          <Plus className="w-5 h-5" strokeWidth={1.75} /> New order
        </Link>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Order no., customer name, phone or place"
            className="w-full h-11 pl-10 pr-3 border border-slate-300 rounded-lg bg-white text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-base text-slate-700 cursor-pointer">
          <input type="checkbox" className="w-5 h-5 accent-blue-700" checked={showFuture} onChange={(e) => setShowFuture(e.target.checked)} />
          Show later deliveries too
        </label>
        <span className="text-slate-500 sm:ml-auto tabular-nums">{rows.length} {rows.length === 1 ? "order" : "orders"}</span>
      </div>

      {error && <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{error}</div>}

      <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 [&_th]:font-medium">
            <tr>
              <th className="py-3 px-3">Delivery</th>
              <th className="py-3 px-3">Order no.</th>
              <th className="py-3 px-3">Customer</th>
              <th className="py-3 px-3">Place</th>
              <th className="py-3 px-3">From – to</th>
              <th className="py-3 px-3 text-right">Amount</th>
              <th className="py-3 px-3">Status</th>
              <th className="py-3 px-3 text-right"><span className="sr-only">Action</span></th>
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
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="tabular-nums font-medium text-slate-900">
                      {date ? formatDate(date) : "—"} {formatTime(o.deliveryTime)}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1">
                      <DueBadge daysAway={daysAway} />
                      {!o.deliveryDate && <span className="text-xs text-slate-500">(from date)</span>}
                    </div>
                  </td>
                  <td className="py-2 px-3">
                    <Link href={`/quotations/${o.id}`} className="font-mono font-medium text-blue-800 hover:underline">
                      {o.quotationNumber}
                    </Link>
                  </td>
                  <td className="py-2 px-3">
                    <div className="text-slate-900">{o.customerName}</div>
                    <div className="text-xs text-slate-500 tabular-nums">{o.customerPhone}</div>
                  </td>
                  <td className="py-2 px-3 max-w-[220px]">
                    <div className="text-slate-800 truncate">{o.placeOfSupply || o.deliveryLocation || "—"}</div>
                    {o.eventName && <div className="text-xs text-slate-500 truncate">{o.eventName}</div>}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap tabular-nums text-slate-700">
                    {formatDate(o.rentalStartDate)} → {formatDate(o.rentalEndDate)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-slate-900">{formatINR(o.grandTotal)}</td>
                  <td className="py-2 px-3">
                    <StatusPill status={o.status} kind="ORDER" />
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {canTransfer && o.status === "ACCEPTED" ? (
                      <button
                        onClick={() => openTransfer(o)}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium transition-colors"
                      >
                        <ArrowRightLeft className="w-4 h-4" strokeWidth={1.75} /> Make bill
                      </button>
                    ) : canMarkOk && o.status !== "ACCEPTED" ? (
                      <button
                        onClick={() => markOk(o)}
                        disabled={markingId === o.id}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium transition-colors disabled:opacity-50"
                        title="Press when the customer agrees to this order"
                      >
                        Customer OK&apos;d
                      </button>
                    ) : (
                      <Link href={`/quotations/${o.id}`} className="text-blue-800 font-medium hover:underline">
                        Open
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
        <div role="dialog" aria-modal="true" aria-label="Make bill" className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-5 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Make bill</h2>
                <p className="text-slate-600 mt-1">
                  Order <span className="font-mono">{transferOrder.quotationNumber}</span> for {transferOrder.customerName},{" "}
                  {formatINR(transferOrder.grandTotal)}. The bill is made with the same items, place and delivery date. It starts as a Draft.
                </p>
              </div>
              <button onClick={() => setTransferOrder(null)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-700 mb-1">Advance paid now (₹)</label>
                <NumberInput
                  min="0"
                  step="0.01"
                  value={advancePaid || ""}
                  onChange={(e) => setAdvancePaid(Number(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base tabular-nums"
                />
                {(transferOrder?.advanceRequired || 0) > 0 && (
                  <p className="text-xs text-slate-500 mt-1">Asked for: ₹{Number(transferOrder?.advanceRequired).toLocaleString("en-IN")}</p>
                )}
              </div>
              <div>
                <label className="block text-slate-700 mb-1">Paid by</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI / GPay / PhonePe</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </div>
            </div>

            {transferError && <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{transferError}</div>}

            <div className="flex justify-end gap-2">
              <button onClick={() => setTransferOrder(null)} className="h-11 px-4 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-base">
                Cancel
              </button>
              <button
                onClick={confirmTransfer}
                disabled={transferring}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium disabled:opacity-60"
              >
                {transferring ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRightLeft className="w-4 h-4" />}
                {transferring ? "Making bill…" : "Make bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
