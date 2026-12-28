"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, Clock, Loader2, MapPin, Phone, Truck } from "lucide-react";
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
 * Deliveries due: goods that are late, due today or coming up — quotations the customer has OK'd (still to be made
 * into a bill entry) and bill entries whose goods have not left yet. "Make bill entry" opens the quotation's own
 * Make bill entry box, the one place a quotation becomes a bill.
 */
export default function AlertsPage() {
  const { hasAnyPermission } = useAuth();
  const canConvert = hasAnyPermission([...ROUTE_PERMISSIONS.quotationConvert]);

  const [days, setDays] = useState(3);
  const [alerts, setAlerts] = useState<DeliveryAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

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

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 text-sm pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Deliveries due</h1>
          <p className="text-sm text-slate-600 mt-1">
            Quotations the customer has OK&apos;d and bill entries whose goods have not gone out, by date and time. Late ones are shown first.
          </p>
        </div>
        <div className="grid grid-cols-4 sm:flex gap-1 bg-slate-100 border border-slate-200 rounded-lg p-1 sm:self-start shrink-0" role="tablist" aria-label="Days to show">
          {RANGES.map((r) => (
            <button
              key={r.days}
              role="tab"
              aria-selected={days === r.days}
              onClick={() => {
                setLoading(true);
                setDays(r.days);
              }}
              className={`min-h-10 px-1 sm:px-4 py-1 rounded-md text-sm leading-tight sm:text-base sm:whitespace-nowrap ${days === r.days ? "bg-white shadow-xs text-slate-900 font-medium" : "text-slate-600 hover:text-slate-900"}`}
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
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`pill ${a.kind !== "BILL" ? "pill-blue" : "pill-orange"}`}
                        >
                          {a.kind !== "BILL" ? "Quotation" : "Bill, goods not sent"}
                        </span>
                        <Link href={a.href} className="text-slate-700 whitespace-nowrap hover:underline">
                          {a.number}
                        </Link>
                      </div>
                      <div className="font-medium text-slate-900 text-base mt-1.5">{a.customerName}</div>
                    </div>
                    <div className="sm:shrink-0 sm:text-right max-sm:flex max-sm:flex-wrap max-sm:gap-x-3">
                      <div className="font-medium text-slate-900">{formatDate(a.deliveryDate)}</div>
                      <div className="text-slate-600 flex items-center sm:justify-end gap-1">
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

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <span className="tabular-nums text-base text-slate-900">{formatINR(a.amount)}</span>
                    {a.kind !== "BILL" && canConvert && a.status === "ACCEPTED" ? (
                      // Opens the quotation with its Make bill entry box (the one place a quotation becomes a bill)
                      <Link
                        href={`/quotations/${a.id}?make=1`}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-medium transition-colors"
                      >
                        <ArrowRightLeft className="w-4 h-4" strokeWidth={1.75} /> Make bill entry
                      </Link>
                    ) : (
                      <Link
                        href={a.href}
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-medium transition-colors"
                      >
                        {a.kind === "BILL" ? <Truck className="w-4 h-4" strokeWidth={1.75} /> : null}
                        {a.kind === "BILL"
                          ? "Open bill to send goods"
                          : a.status === "ACCEPTED"
                            ? "Open quotation"
                            : "Open quotation – needs customer OK"}
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

    </div>
  );
}
