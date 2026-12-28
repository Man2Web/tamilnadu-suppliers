"use client";

import React, { use, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Pencil, PackagePlus } from "lucide-react";
import { formatDate, formatDateTime, todayISO } from "@/components/makebill/shared";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatINR } from "@/lib/calculations/financial";
import { freeOn } from "@/lib/inventory/freeOn";
import type { ItemStory } from "@/lib/inventory/stockStory";

const toolBtn = "inline-flex items-center gap-1.5 min-h-10 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-medium";
const boxCls = "bg-white border border-slate-200 rounded-xl";
const nothing = "px-4 pb-4 text-base text-slate-600";
const late = (daysLeft: number | null) => (daysLeft === null ? "" : daysLeft < 0 ? `${-daysLeft} ${daysLeft === -1 ? "day" : "days"} late` : daysLeft === 0 ? "today" : daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`);

/** One item: how many we own, where every piece is now, what is booked, and everything that happened to its stock. */
export default function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { isSuperAdmin, hasPermission } = useAuth();
  const [story, setStory] = useState<ItemStory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let on = true;
    fetch(`/api/products/${id}/story`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new Error(data?.error || "Could not load this item. Check the internet and try again.");
        if (on) setStory(data);
      })
      .catch((e: Error) => on && setError(e.message));
    return () => {
      on = false;
    };
  }, [id]);

  const back = (
    <Link href="/inventory/products" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
      <ArrowLeft className="w-4 h-4" aria-hidden="true" /> All items
    </Link>
  );
  if (error) {
    return (
      <div className="space-y-4">
        {back}
        <p role="alert" className={`${boxCls} p-6 text-lg text-slate-900`}>{error}</p>
      </div>
    );
  }
  if (!story) return <p role="status" className="mt-16 text-center text-base text-slate-600">Loading…</p>;

  const { product: p, out, booked, history } = story;
  const free = /^\d{4}-\d{2}-\d{2}$/.test(date) ? freeOn(date, today, p.availableQuantity, out, booked) : null;
  const counts = [
    { label: "We own", n: p.totalOwnedQuantity },
    { label: "In the godown", n: p.availableQuantity, tone: "text-emerald-700" },
    { label: "Out on rent", n: p.rentedQuantity, tone: p.rentedQuantity > 0 ? "text-amber-800" : "" },
    { label: "Damaged", n: p.damagedQuantity, tone: p.damagedQuantity > 0 ? "text-rose-700" : "" },
    { label: "Missing", n: p.missingQuantity || 0, tone: p.missingQuantity > 0 ? "text-rose-700" : "" },
  ];
  const shown = all ? history : history.slice(0, 12);

  return (
    <div className="space-y-4 max-w-[1600px] mx-auto pb-12">
      <header>
        {back}
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1>{p.name}</h1>
            <p className="text-base text-slate-700">
              {[p.sizeSpec, p.categoryName, p.defaultRentalRate > 0 ? `${formatINR(p.defaultRentalRate)} a day` : "No rate yet", p.isActive === false ? "Not in use" : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(isSuperAdmin || hasPermission("products:edit")) && (
              <Link href={`/inventory/products?edit=${p.id}`} className={toolBtn}>
                <Pencil className="w-4 h-4" aria-hidden="true" /> Edit item
              </Link>
            )}
            {(isSuperAdmin || hasPermission("products:edit") || hasPermission("stock:adjust")) && (
              <Link href={`/inventory/stock-entry?item=${p.id}`} className={toolBtn}>
                <PackagePlus className="w-4 h-4" aria-hidden="true" /> Add or remove stock
              </Link>
            )}
          </div>
        </div>
      </header>

      <dl className={`${boxCls} grid grid-cols-2 sm:grid-cols-5 sm:divide-x divide-slate-200`}>
        {counts.map((c, i) => (
          <div key={c.label} className={`px-4 py-3 ${i === 0 ? "max-sm:col-span-2" : ""}`}>
            <dt className="text-sm text-slate-600">{c.label}</dt>
            <dd className={`text-2xl font-bold tabular-nums ${c.tone || "text-slate-900"}`}>{c.n.toLocaleString("en-IN")}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Free on a date" className={`${boxCls} px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-base`}>
        <label className="flex items-center gap-2 text-slate-800">
          Free on
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900" />
        </label>
        {free !== null && (
          <p aria-live="polite" className={`text-lg font-semibold tabular-nums ${free < 0 ? "text-rose-700" : "text-slate-900"}`}>
            {free < 0 ? `${-free} short: more is booked than we have` : `${free.toLocaleString("en-IN")} ${free === 1 ? "piece" : "pieces"} free`}
          </p>
        )}
      </section>

      <section className={boxCls}>
        <h2 className="px-4 py-3 text-base font-semibold text-slate-900">Where they are now</h2>
        {out.length === 0 ? (
          <p className={nothing}>None are out. All good pieces are in the godown.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-200">
            {out.map((o, i) => (
              <li key={i} className="px-4 py-2.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 text-base">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="font-semibold text-slate-900 tabular-nums">{o.pieces} </span>
                  {o.billId ? <Link href={`/bills/${o.billId}#returns`} className="font-medium text-blue-700 hover:underline">{o.customerName}</Link> : <span>{o.customerName || "On rent"}</span>}
                  <span className="text-slate-600"> {[o.place, o.billNumber].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={(o.daysLeft ?? 0) < 0 ? "text-rose-700 font-medium" : "text-slate-700"}>
                  {o.backBy ? `Back by ${formatDate(o.backBy)}, ${late(o.daysLeft)}` : "No return date"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={boxCls}>
        <h2 className="px-4 py-3 text-base font-semibold text-slate-900">Booked, not sent yet</h2>
        {booked.length === 0 ? (
          <p className={nothing}>Nothing booked.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-200">
            {booked.map((b, i) => (
              <li key={i} className="px-4 py-2.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 text-base">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="font-semibold text-slate-900 tabular-nums">{b.pieces} </span>
                  {b.id ? <Link href={b.kind === "BILL" ? `/bills/${b.id}` : `/quotations/${b.id}`} className="font-medium text-blue-700 hover:underline">{b.customerName}</Link> : "Booked"}
                  <span className="text-slate-600"> {[b.place, b.number, b.kind === "QUOTATION" ? "agreed quotation" : ""].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="text-slate-700">
                  {formatDate(b.from)}
                  {b.to && b.to !== b.from ? ` to ${formatDate(b.to)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={boxCls}>
        <h2 className="px-4 py-3 text-base font-semibold text-slate-900">Stock history</h2>
        {history.length === 0 ? (
          <p className={nothing}>Nothing has changed this item&apos;s stock yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-200">
            {shown.map((h) => (
              <li key={h.id} className="px-4 py-2.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 text-base">
                <span className="min-w-0 flex-1 basis-56 text-slate-900">
                  {h.what}
                  {h.billId && (
                    <span className="text-slate-600">
                      {" · "}
                      <Link href={`/bills/${h.billId}`} className="text-blue-700 hover:underline">{h.billNumber}</Link> {h.customerName}
                    </span>
                  )}
                  <span className="block text-sm text-slate-600">{formatDateTime(h.at)}</span>
                </span>
                <span className="text-slate-700 tabular-nums">{h.godownAfter} in the godown after</span>
              </li>
            ))}
          </ul>
        )}
        {history.length > shown.length && (
          <button type="button" onClick={() => setAll(true)} className="w-full h-11 border-t border-slate-200 text-base font-medium text-blue-700">
            Show all {history.length}
          </button>
        )}
      </section>
    </div>
  );
}
