"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ListSearch, ListTabs } from "@/components/documents/ListParts";
import { formatDate, todayISO } from "@/components/makebill/shared";
import { BILL_VIEW } from "@/components/layout/menuLinks";
import { usePeriod } from "@/components/books/Period";
import DownloadExcel from "@/components/ui/DownloadExcel";
import { useAuth } from "@/lib/auth/AuthContext";
import { isLiveBill } from "@/lib/books/dashboard";
import { formatINR } from "@/lib/calculations/financial";
import { freeOn } from "@/lib/inventory/freeOn";
import type { BookedAhead, OutPlace } from "@/lib/inventory/stockStory";
import type { Bill, Product } from "@/lib/types";

// ============================================================================
// Stock report, four questions: how many are free on a date, what is out and with whom, what is rented most,
// and what is damaged or missing. The counts are the same ones the item pages show.
// ============================================================================

const boxCls = "bg-white rounded-xl overflow-hidden border border-slate-200";
const th = "py-2.5 px-3 font-medium";
const td = "py-2.5 px-3";
const num = "text-right tabular-nums";
const itemName = (name: string, size?: string | null) => (size ? `${name} (${size})` : name);
const lateWords = (n: number | null) => (n === null ? "" : n < 0 ? `${-n} ${n === -1 ? "day" : "days"} late` : n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

/** Rows of each item (Map.groupBy is missing on older phones). */
function byItem<T extends { productId: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.productId, [...(out.get(r.productId) || []), r]);
  return out;
}

interface Data {
  products: Product[];
  out: OutPlace[];
  booked: BookedAhead[];
  bills: Bill[] | null;
}

async function load(url: string) {
  const res = await fetch(url, { credentials: "include", cache: "no-store" });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Could not load the stock report. Check the internet and try again.");
  return data;
}

export default function StockReportPage() {
  return (
    <Suspense fallback={<p role="status" className="py-16 text-center text-base text-slate-600">Loading…</p>}>
      <StockReport />
    </Suspense>
  );
}

function StockReport() {
  const { loading, hasPermission } = useAuth();
  const seesBills = BILL_VIEW.some((p) => hasPermission(p as Parameters<typeof hasPermission>[0]));
  const show = useSearchParams().get("show") || "free";
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const today = todayISO();
  const [date, setDate] = useState(today);
  const dates = usePeriod("year", ["month", "last-month", "year", "last-year", "all", "custom"]);

  useEffect(() => {
    if (loading) return;
    let on = true;
    Promise.all([load("/api/products?all=1"), load("/api/inventory/out"), seesBills ? load("/api/bills") : null])
      .then(([products, goods, bills]) => on && setData({ products, out: goods.out, booked: goods.booked, bills }))
      .catch((e: Error) => on && setError(e.message));
    return () => {
      on = false;
    };
  }, [loading, seesBills]);

  const words = search.trim().toLowerCase();
  const found = (text: string) => !words || text.toLowerCase().includes(words);

  const free = useMemo(() => {
    if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const outOf = byItem(data.out);
    const bookedOf = byItem(data.booked);
    return data.products
      .filter((p) => p.isActive !== false)
      .map((p) => {
        const out = outOf.get(p.id) || [];
        const booked = bookedOf.get(p.id) || [];
        const good = p.availableQuantity + out.reduce((n, o) => n + o.pieces, 0);
        const n = freeOn(date, today, p.availableQuantity, out, booked);
        return { p, good, busy: good - n, free: n };
      })
      .sort((a, b) => Number(a.free >= 0) - Number(b.free >= 0) || a.p.name.localeCompare(b.p.name));
  }, [data, date, today]);

  const most = useMemo(() => {
    const totals = new Map<string, { id: string; name: string; bills: number; pieces: number; rent: number }>();
    for (const b of (data?.bills || []).filter((x) => isLiveBill(x) && dates.covers(x.billDate))) {
      const seen = new Set<string>();
      for (const l of b.documentLines || []) {
        if (l.entryType === "note" || !l.productId) continue;
        const row = totals.get(l.productId) || { id: l.productId, name: "", bills: 0, pieces: 0, rent: 0 };
        row.name = itemName(l.itemName || row.name, l.sizeSpec);
        if (!seen.has(l.productId)) row.bills += 1;
        seen.add(l.productId);
        row.pieces += Number(l.quantity) || 0;
        row.rent += Number(l.amount) || 0;
        totals.set(l.productId, row);
      }
    }
    return [...totals.values()].sort((a, b) => b.pieces - a.pieces || b.rent - a.rent);
  }, [data, dates]);

  if (loading || (!data && !error)) return <p role="status" className="py-16 text-center text-base text-slate-600">Loading…</p>;

  const freeRows = free.filter((r) => found(`${r.p.name} ${r.p.alias || ""} ${r.p.sizeSpec || ""} ${r.p.categoryName || ""}`));
  const outRows = (data?.out || []).filter((o) => found(`${o.itemName} ${o.sizeSpec || ""} ${o.customerName} ${o.place} ${o.billNumber}`));
  const mostRows = most.filter((m) => found(m.name));
  const badRows = (data?.products || []).filter((p) => (p.damagedQuantity > 0 || p.missingQuantity > 0) && found(`${p.name} ${p.sizeSpec || ""}`));
  const short = free.filter((r) => r.free < 0).length;

  const tabs = [
    { key: "free", label: "Free on a date", count: short || undefined },
    { key: "out", label: "Out now", count: data?.out.length },
    ...(seesBills ? [{ key: "most", label: "Rented most" }] : []),
    { key: "damaged", label: "Damaged and missing", count: (data?.products || []).filter((p) => p.damagedQuantity > 0 || p.missingQuantity > 0).length },
  ];
  const now = tabs.some((t) => t.key === show) ? show : "free";
  const nothing = (text: string) => <p className="p-8 text-center text-base text-slate-600">{text}</p>;
  const item = (id: string, name: string) => <Link href={`/inventory/products/${id}`} className="font-medium text-blue-700 hover:underline">{name}</Link>;

  const excel = () => {
    if (now === "out")
      return [{ name: "Out now", columns: [
        { label: "Item", value: (o: OutPlace) => itemName(o.itemName, o.sizeSpec) },
        { label: "Pieces", type: "number" as const, total: true, value: (o: OutPlace) => o.pieces },
        { label: "Customer", value: (o: OutPlace) => o.customerName },
        { label: "Hall / place", value: (o: OutPlace) => o.place },
        { label: "Bill no.", value: (o: OutPlace) => o.billNumber },
        { label: "Back by", type: "date" as const, value: (o: OutPlace) => o.backBy },
      ], rows: outRows }];
    if (now === "most")
      return [{ name: "Rented most", columns: [
        { label: "Item", value: (m: (typeof mostRows)[number]) => m.name },
        { label: "Bills", type: "number" as const, value: (m: (typeof mostRows)[number]) => m.bills },
        { label: "Pieces", type: "number" as const, total: true, value: (m: (typeof mostRows)[number]) => m.pieces },
        { label: "Rent", type: "money" as const, value: (m: (typeof mostRows)[number]) => m.rent },
      ], rows: mostRows }];
    if (now === "damaged")
      return [{ name: "Damaged and missing", columns: [
        { label: "Item", value: (p: Product) => itemName(p.name, p.sizeSpec) },
        { label: "We own", type: "number" as const, value: (p: Product) => p.totalOwnedQuantity },
        { label: "Damaged", type: "number" as const, value: (p: Product) => p.damagedQuantity },
        { label: "Missing", type: "number" as const, value: (p: Product) => p.missingQuantity },
      ], rows: badRows }];
    return [{ name: "Free on a date", columns: [
      { label: "Item", value: (r: (typeof freeRows)[number]) => itemName(r.p.name, r.p.sizeSpec) },
      { label: "Good pieces", type: "number" as const, value: (r: (typeof freeRows)[number]) => r.good },
      { label: "Out or booked", type: "number" as const, value: (r: (typeof freeRows)[number]) => r.busy },
      { label: "Free", type: "number" as const, value: (r: (typeof freeRows)[number]) => r.free },
    ], rows: freeRows }];
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-4 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/reports" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 print:hidden">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> All reports
          </Link>
          <h1>Stock report</h1>
        </div>
        <DownloadExcel file={`Stock report ${now === "free" ? date : today}`} sheets={excel} disabled={!data} />
      </div>
      <ListTabs tabs={tabs} now={now} base="/reports/stock" label="Stock report" />
      <div className="flex flex-wrap items-center gap-3">
        <ListSearch value={search} onChange={setSearch} placeholder={now === "out" ? "Item, customer, place or bill no." : "Item name or size"} />
        {now === "free" && (
          <label className="flex items-center gap-2 text-base text-slate-800">
            Free on
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900" />
          </label>
        )}
        {now === "most" && dates.picker}
      </div>

      <div className={boxCls}>
        {error ? (
          <p role="alert" className="p-8 text-center text-base text-rose-700">{error}</p>
        ) : now === "out" ? (
          outRows.length === 0 ? nothing(words ? "No items found." : "Nothing is out now.") : (
            <div className="overflow-x-auto">
              <table className="cards cards-tab w-full text-left text-base">
                <thead><tr className="border-b border-slate-200 text-sm"><th className={th}>Item</th><th className={`${th} text-right`}>Pieces</th><th className={th}>With</th><th className={th}>Bill no.</th><th className={th}>Back by</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {outRows.map((o, i) => (
                    <tr key={i} className="align-top">
                      <td className={`card-title ${td}`}>{item(o.productId, itemName(o.itemName, o.sizeSpec))}</td>
                      <td data-label="Pieces" className={`card-side ${td} ${num} font-semibold`}>{o.pieces}</td>
                      <td data-label="With" className={td}>{o.customerName}{o.place && <span className="block text-sm text-slate-600">{o.place}</span>}</td>
                      <td data-label="Bill no." className={`${td} whitespace-nowrap`}>{o.billId ? <Link href={`/bills/${o.billId}#returns`} className="text-blue-700 hover:underline">{o.billNumber}</Link> : ""}</td>
                      <td data-label="Back by" className={`${td} ${(o.daysLeft ?? 0) < 0 ? "text-rose-700 font-medium" : ""}`}>{o.backBy ? `${formatDate(o.backBy)}, ${lateWords(o.daysLeft)}` : "No return date"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : now === "most" ? (
          mostRows.length === 0 ? nothing("No items on bills in these dates.") : (
            <div className="overflow-x-auto">
              <table className="cards cards-grid w-full text-left text-base">
                <thead><tr className="border-b border-slate-200 text-sm"><th className={th}>Item</th><th className={`${th} text-right`}>Bills</th><th className={`${th} text-right`}>Pieces</th><th className={`${th} text-right`}>Rent</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {mostRows.map((m) => (
                    <tr key={m.id}><td className={`card-title ${td}`}>{item(m.id, m.name)}</td><td data-label="Bills" className={`${td} ${num}`}>{m.bills}</td><td data-label="Pieces" className={`${td} ${num} font-semibold`}>{m.pieces.toLocaleString("en-IN")}</td><td data-label="Rent" className={`${td} ${num}`}>{formatINR(m.rent)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : now === "damaged" ? (
          badRows.length === 0 ? nothing("No items are damaged or missing.") : (
            <div className="overflow-x-auto">
              <table className="cards cards-grid w-full text-left text-base">
                <thead><tr className="border-b border-slate-200 text-sm"><th className={th}>Item</th><th className={`${th} text-right`}>We own</th><th className={`${th} text-right`}>Damaged</th><th className={`${th} text-right`}>Missing</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {badRows.map((p) => (
                    <tr key={p.id}><td className={`card-title ${td}`}>{item(p.id, itemName(p.name, p.sizeSpec))}</td><td data-label="We own" className={`${td} ${num}`}>{p.totalOwnedQuantity}</td><td data-label="Damaged" className={`${td} ${num} ${p.damagedQuantity > 0 ? "text-rose-700 font-semibold" : "text-slate-500"}`}>{p.damagedQuantity}</td><td data-label="Missing" className={`${td} ${num} ${p.missingQuantity > 0 ? "text-rose-700 font-semibold" : "text-slate-500"}`}>{p.missingQuantity}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : freeRows.length === 0 ? nothing(/^\d{4}/.test(date) ? "No items found." : "Choose a date.") : (
          <div className="overflow-x-auto">
            <table className="cards cards-grid w-full text-left text-base">
              <thead><tr className="border-b border-slate-200 text-sm"><th className={th}>Item</th><th className={`${th} text-right`}>Good pieces</th><th className={`${th} text-right`}>Out or booked</th><th className={`${th} text-right`}>Free</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {freeRows.map((r) => (
                  <tr key={r.p.id}><td className={`card-title ${td}`}>{item(r.p.id, itemName(r.p.name, r.p.sizeSpec))}</td><td data-label="Good pieces" className={`${td} ${num}`}>{r.good}</td><td data-label="Out or booked" className={`${td} ${num} ${r.busy > 0 ? "" : "text-slate-500"}`}>{r.busy}</td><td data-label="Free" className={`${td} ${num} font-semibold ${r.free < 0 ? "text-rose-700" : "text-emerald-700"}`}>{r.free < 0 ? `${-r.free} short` : r.free}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
