"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Clock, Loader2, Package, PackageX, Search } from "lucide-react";
import type { Bill } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";

type Tab = "INCIDENTS" | "OVERDUE" | "PRODUCTS";

const FINISHED = ["CLOSED", "SETTLED", "PAID", "CANCELLED", "DRAFT"];
const GOODS_OUT = ["OUT_ON_RENT", "PARTIALLY_RETURNED", "RETURN_INSPECTION", "PENDING_SETTLEMENT"];

interface IncidentRow {
  key: string;
  bill: Bill;
  itemName: string;
  productKey: string;
  damaged: number;
  damageDecision?: string;
  damageAmount: number;
  missing: number;
  missingDecision?: string;
  missingAmount: number;
}

interface OverdueRow {
  key: string;
  bill: Bill;
  itemName: string;
  productKey: string;
  sent: number;
  outstanding: number;
  expected: string;
  daysLate: number;
}

function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : 0;
}

/** Fetches full bills (with item quantities) a few at a time. */
async function fetchDetails(ids: string[]): Promise<Bill[]> {
  const out: Bill[] = [];
  for (let i = 0; i < ids.length; i += 4) {
    const batch = await Promise.all(
      ids.slice(i, i + 4).map((id) =>
        fetch(`/api/bills/${id}`, { credentials: "include" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      )
    );
    out.push(...(batch.filter(Boolean) as Bill[]));
  }
  return out;
}

function Decision({ decision, amount }: { decision?: string; amount: number }) {
  if (decision === "ADD_CHARGE")
    return <span className="pill pill-red">Charged {formatINR(amount)}</span>;
  if (decision === "NO_CHARGE")
    return <span className="pill pill-gray">No charge</span>;
  return <span className="pill pill-orange">Decision pending</span>;
}

export default function ShortagesPage() {
  const [today] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()));
  const [details, setDetails] = useState<Bill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("INCIDENTS");
  const [search, setSearch] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        const list = (Array.isArray(data) ? data : []) as Bill[];
        // Only open the bills that can have a shortage: damaged/missing recorded, or goods still out past the return date.
        const ids = list
          .filter((b) => b.status !== "CANCELLED" && b.status !== "DRAFT")
          .filter((b) => {
            const hasIncidents = Number(b.totalDamaged || 0) + Number(b.totalMissing || 0) > 0;
            const goodsOut = !FINISHED.includes(String(b.status)) && (Number(b.totalDispatched || 0) > 0 || GOODS_OUT.includes(String(b.status)));
            const late = Boolean(b.isOverdue) || (Boolean(b.expectedReturnDate) && String(b.expectedReturnDate) < today);
            return hasIncidents || (goodsOut && late);
          })
          .map((b) => b.id);
        return fetchDetails(ids);
      })
      .then((full) => !ignore && setDetails(full))
      .catch((e: Error) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, [today]);

  const { incidents, overdue } = useMemo(() => {
    const incidents: IncidentRow[] = [];
    const overdue: OverdueRow[] = [];
    for (const bill of details || []) {
      const lines = ((bill.items && bill.items.length ? bill.items : bill.documentLines) || []).filter((l: any) => l.entryType !== "note") as any[];
      const goodsOut = !FINISHED.includes(String(bill.status)) && (Number(bill.totalDispatched || 0) > 0 || GOODS_OUT.includes(String(bill.status)));
      const expected = String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10);
      const daysLate = expected ? daysBetween(expected, today) : 0;
      for (const l of lines) {
        const productKey = l.productId || l.itemName;
        const damaged = Number(l.quantityDamaged || 0);
        const missing = Number(l.quantityMissing || 0);
        if (damaged > 0 || missing > 0) {
          incidents.push({
            key: `${bill.id}-${l.id}`,
            bill,
            itemName: l.itemName,
            productKey,
            damaged,
            damageDecision: l.damageChargeDecision,
            damageAmount: Number(l.damageChargeAmount || 0),
            missing,
            missingDecision: l.missingChargeDecision,
            missingAmount: Number(l.missingChargeAmount || 0),
          });
        }
        if (goodsOut && daysLate > 0) {
          const sent = Number(l.dispatchedQuantity ?? l.quantity ?? 0);
          const good = Number(l.quantityReturnedGood ?? l.returnedGoodQuantity ?? 0);
          const outstanding = Math.max(0, sent - good - damaged - missing);
          if (outstanding > 0) {
            overdue.push({ key: `${bill.id}-${l.id}`, bill, itemName: l.itemName, productKey, sent, outstanding, expected, daysLate });
          }
        }
      }
    }
    overdue.sort((a, b) => b.daysLate - a.daysLate);
    incidents.sort((a, b) => String(b.bill.billDate).localeCompare(String(a.bill.billDate)));
    return { incidents, overdue };
  }, [details, today]);

  const q = search.trim().toLowerCase();
  const matches = (bill: Bill, item: string) => !q || `${bill.billNumber} ${bill.customerName} ${bill.customerPhone || ""} ${item}`.toLowerCase().includes(q);
  const isPending = (r: IncidentRow) =>
    (r.damaged > 0 && (!r.damageDecision || r.damageDecision === "PENDING_DECISION")) ||
    (r.missing > 0 && (!r.missingDecision || r.missingDecision === "PENDING_DECISION"));

  const shownIncidents = incidents.filter((r) => matches(r.bill, r.itemName) && (!pendingOnly || isPending(r)));
  const shownOverdue = overdue.filter((r) => matches(r.bill, r.itemName));

  const products = (() => {
    const map = new Map<string, { key: string; name: string; damaged: number; missing: number; outstanding: number; bills: Set<string> }>();
    const get = (key: string, name: string) => {
      const p = map.get(key) || { key, name, damaged: 0, missing: 0, outstanding: 0, bills: new Set<string>() };
      map.set(key, p);
      return p;
    };
    for (const r of incidents) {
      const p = get(r.productKey, r.itemName);
      p.damaged += r.damaged;
      p.missing += r.missing;
      p.bills.add(r.bill.id);
    }
    for (const r of overdue) {
      const p = get(r.productKey, r.itemName);
      p.outstanding += r.outstanding;
      p.bills.add(r.bill.id);
    }
    return [...map.values()]
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => b.missing + b.outstanding + b.damaged - (a.missing + a.outstanding + a.damaged));
  })();

  const pendingCount = incidents.filter(isPending).length;

  const tabs: { key: Tab; label: string; count: number; icon: React.ElementType }[] = [
    { key: "INCIDENTS", label: "Missing & damaged", count: incidents.length, icon: PackageX },
    { key: "OVERDUE", label: "Not returned on time", count: overdue.length, icon: Clock },
    { key: "PRODUCTS", label: "Totals by product", count: products.length, icon: Package },
  ];

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-600" />
          Shortage list
        </h1>
        <p className="text-xs text-slate-500 mt-1">Items that came back damaged or missing, and items still out after the return date.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Damaged / missing lines</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{incidents.length}</div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-3 bg-amber-50/40">
          <div className="text-amber-800 font-semibold">Charge decision pending</div>
          <div className="text-lg font-semibold text-amber-800 font-mono">{pendingCount}</div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-3 bg-rose-50/40">
          <div className="text-rose-700 font-semibold">Units still out past return date</div>
          <div className="text-lg font-semibold text-rose-700 font-mono">{overdue.reduce((s, r) => s + r.outstanding, 0)}</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col xl:flex-row xl:items-center gap-3 shadow-xs">
        <div className="inline-flex flex-wrap max-w-full gap-0.5 p-0.5 rounded-xl bg-[var(--fill)] text-sm shrink-0" role="tablist">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className={`flex items-center gap-1.5 px-3 h-9 rounded-[1rem] whitespace-nowrap ${active ? "bg-white text-slate-900 font-semibold shadow-[0_2px_6px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.05)]" : "text-slate-700 hover:text-slate-900"}`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}{details ? ` (${t.count})` : ""}
              </button>
            );
          })}
        </div>
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === "PRODUCTS" ? "Search by product" : "Search by bill no., customer, phone or item"}
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        {tab === "INCIDENTS" && (
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none shrink-0">
            <input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
            Only decision pending
          </label>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs">{error}</div>
        ) : !details ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Checking bills…
          </div>
        ) : tab === "INCIDENTS" ? (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3 text-right">Damaged</th>
                  <th className="py-2.5 px-3">Damage charge</th>
                  <th className="py-2.5 px-3 text-right">Missing</th>
                  <th className="py-2.5 px-3">Missing charge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shownIncidents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      {incidents.length === 0 ? "No damaged or missing items recorded." : "Nothing matches."}
                    </td>
                  </tr>
                )}
                {shownIncidents.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50/60">
                    <td data-label="Bill No." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                      {/* Opens the bill at "Damage charges", where the charge is decided */}
                      <Link href={`/bills/${r.bill.id}#damage`} className="text-indigo-700 hover:underline">
                        {r.bill.billNumber}
                      </Link>
                    </td>
                    <td data-label="Customer" className="py-2 px-3">
                      <div className="font-semibold text-slate-800">{r.bill.customerName}</div>
                      {r.bill.customerPhone && <div className="text-2xs text-slate-500 font-mono">{r.bill.customerPhone}</div>}
                    </td>
                    <td className="card-title py-2 px-3 font-semibold text-slate-800">{r.itemName}</td>
                    <td data-label="Damaged" className={`py-2 px-3 text-right font-mono ${r.damaged ? "text-amber-700 font-semibold" : "text-slate-500"}`}>{r.damaged}</td>
                    <td data-label="Damage charge" className="py-2 px-3">{r.damaged > 0 ? <Decision decision={r.damageDecision} amount={r.damageAmount} /> : <span className="text-slate-300">—</span>}</td>
                    <td data-label="Missing" className={`py-2 px-3 text-right font-mono ${r.missing ? "text-rose-700 font-semibold" : "text-slate-500"}`}>{r.missing}</td>
                    <td data-label="Missing charge" className="py-2 px-3">{r.missing > 0 ? <Decision decision={r.missingDecision} amount={r.missingAmount} /> : <span className="text-slate-300">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === "OVERDUE" ? (
          <div className="overflow-x-auto">
            <table className="cards w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3 text-right">Sent</th>
                  <th className="py-2.5 px-3 text-right">Still out</th>
                  <th className="py-2.5 px-3">Due back</th>
                  <th className="py-2.5 px-3 text-right">Days late</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shownOverdue.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      {overdue.length === 0 ? "Nothing is overdue. All goods are back or still within their return date." : "Nothing matches."}
                    </td>
                  </tr>
                )}
                {shownOverdue.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50/60">
                    <td data-label="Bill No." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                      {/* Opens the bill at "Goods coming back", where returns are recorded */}
                      <Link href={`/bills/${r.bill.id}#returns`} className="text-indigo-700 hover:underline">
                        {r.bill.billNumber}
                      </Link>
                    </td>
                    <td data-label="Customer" className="py-2 px-3">
                      <div className="font-semibold text-slate-800">{r.bill.customerName}</div>
                      {r.bill.customerPhone && <div className="text-2xs text-slate-500 font-mono">{r.bill.customerPhone}</div>}
                    </td>
                    <td className="card-title py-2 px-3 font-semibold text-slate-800">{r.itemName}</td>
                    <td data-label="Sent" className="py-2 px-3 text-right font-mono">{r.sent}</td>
                    <td data-label="Still out" className="py-2 px-3 text-right font-mono text-rose-700 font-semibold">{r.outstanding}</td>
                    <td data-label="Due back" className="py-2 px-3 font-mono whitespace-nowrap">{r.expected}</td>
                    <td data-label="Days late" className={`py-2 px-3 text-right font-mono font-semibold ${r.daysLate > 7 ? "text-rose-700" : "text-amber-700"}`}>{r.daysLate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3 text-right">Damaged</th>
                  <th className="py-2.5 px-3 text-right">Missing</th>
                  <th className="py-2.5 px-3 text-right">Still out (late)</th>
                  <th className="py-2.5 px-3 text-right">Bills</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No shortages.
                    </td>
                  </tr>
                )}
                {products.map((p) => (
                  <tr key={p.key} className="hover:bg-slate-50/60">
                    <td className="card-title py-2 px-3 font-semibold text-slate-800">{p.name}</td>
                    <td data-label="Damaged" className="py-2 px-3 text-right font-mono text-amber-700">{p.damaged}</td>
                    <td data-label="Missing" className="py-2 px-3 text-right font-mono text-rose-700">{p.missing}</td>
                    <td data-label="Still out (late)" className="py-2 px-3 text-right font-mono text-indigo-700">{p.outstanding}</td>
                    <td data-label="Bills" className="py-2 px-3 text-right font-mono">{p.bills.size}</td>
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
