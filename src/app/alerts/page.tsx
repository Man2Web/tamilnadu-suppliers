"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Clock, Loader2, MapPin, Phone, Truck, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import type { DeliveryAlert } from "@/app/api/alerts/route";

const RANGES = [
  { days: 0, label: "Today and late" },
  { days: 3, label: "Next 3 days" },
  { days: 7, label: "Next 7 days" },
  { days: 30, label: "Next 30 days" },
];

const formatDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};

const formatTime = (t?: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h)) return t;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

const groupLabel = (daysAway: number) =>
  daysAway < 0 ? "Late" : daysAway === 0 ? "Today" : daysAway === 1 ? "Tomorrow" : "Upcoming";

/**
 * Alert: deliveries that are overdue, due today or coming up — open orders still to be billed and
 * bills whose goods have not left yet. Orders the customer has OK'd can be made into a bill from here.
 */
export default function AlertsPage() {
  const router = useRouter();
  const { hasAnyPermission } = useAuth();
  const canConvert = hasAnyPermission([...ROUTE_PERMISSIONS.quotationConvert]);

  const [days, setDays] = useState(3);
  const [alerts, setAlerts] = useState<DeliveryAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [convertAlert, setConvertAlert] = useState<DeliveryAlert | null>(null);
  const [advancePaid, setAdvancePaid] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/alerts?days=${days}`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load deliveries.");
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [days, reloadKey]);

  const groups = useMemo(() => {
    const order = ["Late", "Today", "Tomorrow", "Upcoming"];
    const map = new Map<string, DeliveryAlert[]>();
    for (const a of alerts) {
      const key = groupLabel(a.daysAway);
      map.set(key, [...(map.get(key) || []), a]);
    }
    return order.filter((k) => map.has(k)).map((k) => ({ label: k, items: map.get(k)! }));
  }, [alerts]);

  const confirmConvert = async () => {
    if (!convertAlert) return;
    setConverting(true);
    setConvertError(null);
    try {
      const res = await fetch(`/api/quotations/${convertAlert.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ advancePaid, paymentMethod }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.bill?.id) throw new Error(data.error || "Could not make the bill.");
      router.push(`/bills/${data.bill.id}`);
    } catch (e: any) {
      setConvertError(e.message);
      setConverting(false);
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 text-sm pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Delivery alerts</h1>
          <p className="text-sm text-slate-600 mt-1">
            Goods to deliver, by date and time. Late ones are shown first.
          </p>
        </div>
        <div className="flex gap-1 bg-slate-100 border border-slate-200 rounded-lg p-1 self-start" role="tablist">
          {RANGES.map((r) => (
            <button
              key={r.days}
              role="tab"
              aria-selected={days === r.days}
              onClick={() => {
                setLoading(true);
                setDays(r.days);
              }}
              className={`h-10 px-4 rounded-md text-base ${days === r.days ? "bg-white shadow-xs text-slate-900 font-medium" : "text-slate-600 hover:text-slate-900"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setReloadKey((k) => k + 1)} className="font-medium underline">
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
        </div>
      ) : alerts.length === 0 && !error ? (
        <div className="py-12 text-center text-base text-slate-600 bg-white border border-slate-200 rounded-xl">
          No deliveries {days === 0 ? "today and none late" : `in the next ${days} days`}.
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.label} className="space-y-2">
            <h2
              className={`text-base font-semibold ${
                g.label === "Late" ? "text-rose-700" : g.label === "Today" ? "text-amber-800" : "text-slate-700"
              }`}
            >
              {g.label} ({g.items.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {g.items.map((a) => (
                <div
                  key={`${a.kind}-${a.id}`}
                  className={`border rounded-xl p-4 bg-white space-y-3 ${
                    a.daysAway < 0 ? "border-rose-300" : a.daysAway === 0 ? "border-amber-300" : "border-slate-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                            a.kind === "ORDER" ? "bg-blue-50 text-blue-800 border-blue-200" : "bg-amber-50 text-amber-800 border-amber-200"
                          }`}
                        >
                          {a.kind === "ORDER" ? "Order" : "Bill entry, goods not sent"}
                        </span>
                        <Link href={a.href} className="font-mono text-slate-700 hover:underline">
                          {a.number}
                        </Link>
                      </div>
                      <div className="font-medium text-slate-900 text-base mt-1.5">{a.customerName}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-medium text-slate-900">{formatDate(a.deliveryDate)}</div>
                      <div className="text-slate-600 flex items-center justify-end gap-1">
                        <Clock className="w-3.5 h-3.5" /> {a.deliveryTime ? formatTime(a.deliveryTime) : "Any time"}
                      </div>
                      {a.dateFromRentalStart && <div className="text-xs text-slate-500">(from date)</div>}
                    </div>
                  </div>

                  <div className="text-slate-600 space-y-0.5">
                    {(a.placeOfSupply || a.eventName) && (
                      <div className="flex items-center gap-1">
                        <MapPin className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{[a.placeOfSupply, a.eventName].filter(Boolean).join(" · ")}</span>
                      </div>
                    )}
                    {a.customerPhone && (
                      <a href={`tel:${a.customerPhone}`} className="flex items-center gap-1 hover:text-slate-900">
                        <Phone className="w-4 h-4" strokeWidth={1.75} /> <span className="tabular-nums">{a.customerPhone}</span>
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <span className="tabular-nums text-base text-slate-900">{formatINR(a.amount)}</span>
                    {a.kind === "ORDER" && canConvert && a.status === "ACCEPTED" ? (
                      <button
                        onClick={() => {
                          setConvertAlert(a);
                          setAdvancePaid(0);
                          setPaymentMethod("CASH");
                          setConvertError(null);
                        }}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium transition-colors"
                      >
                        <ArrowRightLeft className="w-4 h-4" strokeWidth={1.75} /> Make bill
                      </button>
                    ) : (
                      <Link
                        href={a.href}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-medium transition-colors"
                      >
                        {a.kind === "BILL" ? <Truck className="w-4 h-4" strokeWidth={1.75} /> : null}
                        {a.kind === "BILL" ? "Open bill to send goods" : a.status === "ACCEPTED" ? "Open order" : "Open order – needs customer OK"}
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      {convertAlert && (
        <div role="dialog" aria-modal="true" aria-label="Make bill" className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-5 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Make bill</h2>
                <p className="text-slate-600 mt-1">
                  Order <span className="font-mono">{convertAlert.number}</span> for {convertAlert.customerName},{" "}
                  {formatINR(convertAlert.amount)}.
                </p>
              </div>
              <button onClick={() => setConvertAlert(null)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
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
            {convertError && <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{convertError}</div>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setConvertAlert(null)} className="h-11 px-4 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-base">
                Cancel
              </button>
              <button
                onClick={confirmConvert}
                disabled={converting}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium disabled:opacity-60"
              >
                {converting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRightLeft className="w-4 h-4" />}
                {converting ? "Making bill…" : "Make bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
