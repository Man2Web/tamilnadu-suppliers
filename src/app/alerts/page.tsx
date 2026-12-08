"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, BellRing, Clock, Loader2, MapPin, Phone, Truck, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import type { DeliveryAlert } from "@/app/api/alerts/route";

const RANGES = [
  { days: 0, label: "Due & overdue" },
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
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

const groupLabel = (daysAway: number) =>
  daysAway < 0 ? "Overdue" : daysAway === 0 ? "Today" : daysAway === 1 ? "Tomorrow" : "Upcoming";

/**
 * Alert: deliveries that are overdue, due today or coming up — open orders still to be billed and
 * bills whose goods have not left yet. Orders can be converted to a bill entry from here.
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
        if (!res.ok) throw new Error(data.error || "Could not load alerts.");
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
    const order = ["Overdue", "Today", "Tomorrow", "Upcoming"];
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
      if (!res.ok || !data?.bill?.id) throw new Error(data.error || "Could not convert this order to a bill.");
      router.push(`/bills/${data.bill.id}`);
    } catch (e: any) {
      setConvertError(e.message);
      setConverting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <BellRing className="w-5 h-5 text-amber-600" />
            Delivery Alerts
          </h1>
          <p className="text-slate-500 mt-0.5">
            Orders and bills by delivery date and time. Orders still to be billed can be converted to a bill entry here.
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
              className={`px-2.5 py-1 rounded-md font-semibold ${days === r.days ? "bg-white shadow-xs text-slate-900" : "text-slate-600 hover:text-slate-900"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setReloadKey((k) => k + 1)} className="font-semibold underline">
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading alerts…
        </div>
      ) : alerts.length === 0 && !error ? (
        <div className="py-12 text-center text-slate-500 border border-dashed border-slate-300 rounded-xl">
          No deliveries due {days === 0 ? "today or overdue" : `in the next ${days} days`}.
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.label} className="space-y-2">
            <h2
              className={`text-xs font-bold uppercase tracking-wider ${
                g.label === "Overdue" ? "text-rose-700" : g.label === "Today" ? "text-amber-700" : "text-slate-600"
              }`}
            >
              {g.label} ({g.items.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {g.items.map((a) => (
                <div
                  key={`${a.kind}-${a.id}`}
                  className={`border rounded-xl p-3 bg-white space-y-2 ${
                    a.daysAway < 0 ? "border-rose-300" : a.daysAway === 0 ? "border-amber-300" : "border-slate-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            a.kind === "ORDER" ? "bg-indigo-50 text-indigo-700 border-indigo-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {a.kind === "ORDER" ? "ORDER" : "BILL – NOT DISPATCHED"}
                        </span>
                        <Link href={a.href} className="font-mono font-bold text-slate-900 hover:underline">
                          {a.number}
                        </Link>
                      </div>
                      <div className="font-semibold text-slate-900 text-sm mt-1">{a.customerName}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-semibold text-slate-900">{formatDate(a.deliveryDate)}</div>
                      <div className="text-slate-600 flex items-center justify-end gap-1">
                        <Clock className="w-3 h-3" /> {a.deliveryTime ? formatTime(a.deliveryTime) : "No time set"}
                      </div>
                      {a.dateFromRentalStart && <div className="text-[10px] text-slate-400">rental start date</div>}
                    </div>
                  </div>

                  <div className="text-slate-600 space-y-0.5">
                    {(a.placeOfSupply || a.eventName) && (
                      <div className="flex items-center gap-1">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{[a.placeOfSupply, a.eventName].filter(Boolean).join(" · ")}</span>
                      </div>
                    )}
                    {a.customerPhone && (
                      <a href={`tel:${a.customerPhone}`} className="flex items-center gap-1 hover:text-slate-900">
                        <Phone className="w-3 h-3" /> {a.customerPhone}
                      </a>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <span className="font-mono font-semibold text-slate-800">{formatINR(a.amount)}</span>
                    {a.kind === "ORDER" && canConvert ? (
                      <button
                        onClick={() => {
                          setConvertAlert(a);
                          setAdvancePaid(0);
                          setPaymentMethod("CASH");
                          setConvertError(null);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" /> Convert to Bill Entry
                      </button>
                    ) : (
                      <Link
                        href={a.href}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold"
                      >
                        {a.kind === "BILL" ? <Truck className="w-3.5 h-3.5" /> : null}
                        {a.kind === "BILL" ? "Open bill to dispatch" : "View order"}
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
        <div role="dialog" aria-modal="true" aria-label="Convert to Bill Entry" className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Convert to Bill Entry</h2>
                <p className="text-slate-500 mt-0.5">
                  Order <span className="font-mono font-semibold">{convertAlert.number}</span> for {convertAlert.customerName},{" "}
                  {formatINR(convertAlert.amount)}.
                </p>
              </div>
              <button onClick={() => setConvertAlert(null)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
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
            {convertError && <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{convertError}</div>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setConvertAlert(null)} className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold">
                Cancel
              </button>
              <button
                onClick={confirmConvert}
                disabled={converting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-60"
              >
                {converting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRightLeft className="w-3.5 h-3.5" />}
                {converting ? "Creating bill…" : "Create Bill"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
