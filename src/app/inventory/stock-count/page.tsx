"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ClipboardCheck, Loader2, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import type { Product } from "@/lib/types";
import { DEFAULT_CATEGORY, MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";

/** A typed count: blank means "not counted", otherwise a whole number from 0 to 1,000,000. */
const parseCount = (raw: string | undefined): number | null | "bad" | "big" => {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (!/^\d+$/.test(v)) return "bad";
  const n = Number(v);
  return n > MAX_STOCK_QUANTITY ? "big" : n;
};

const categoryOf = (p: Product) => p.categoryName?.trim() || DEFAULT_CATEGORY;

/**
 * Stock count: every item on one page. Staff type the good pieces they counted in the
 * godown and press one Save button. The difference from what the system shows is saved
 * as Stock in / Stock out, so the stock history stays right.
 */
export default function StockCountPage() {
  const { hasPermission, loading: authLoading } = useAuth();
  const canEnter = ROUTE_PERMISSIONS.stockEntry.some((p) => hasPermission(p));

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [onlyZero, setOnlyZero] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/products", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => []);
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load the items.");
        setProducts(Array.isArray(data) ? data.filter((p: Product) => p.isActive !== false) : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Typed counts are lost if the page is closed: ask first.
  const typedCount = Object.values(counts).filter((v) => v.trim() !== "").length;
  useEffect(() => {
    if (typedCount === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [typedCount]);

  const categories = useMemo(
    () => Array.from(new Set(products.map(categoryOf))).sort((a, b) => a.localeCompare(b)),
    [products]
  );

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products
      .filter((p) => !category || categoryOf(p) === category)
      .filter((p) => !onlyZero || p.availableQuantity === 0)
      .filter((p) => !term || [p.name, p.alias, p.sizeSpec, p.sku].some((v) => v && String(v).toLowerCase().includes(term)))
      .sort((a, b) => categoryOf(a).localeCompare(categoryOf(b)) || a.name.localeCompare(b.name));
  }, [products, search, category, onlyZero]);

  const summary = useMemo(() => {
    let items = 0, add = 0, remove = 0, bad = 0;
    for (const p of products) {
      const c = parseCount(counts[p.id]);
      if (c === null) continue;
      if (c === "bad" || c === "big") {
        bad++;
        continue;
      }
      items++;
      const diff = c - p.availableQuantity;
      if (diff > 0) add += diff;
      if (diff < 0) remove += -diff;
    }
    return { items, add, remove, bad };
  }, [products, counts]);

  const focusNext = (index: number) => {
    const next = document.querySelector<HTMLInputElement>(`[data-count-index="${index + 1}"]`);
    if (next) {
      next.focus();
      next.select();
    }
  };

  const save = async () => {
    if (savingRef.current) return;
    if (summary.bad > 0) {
      setError(
        products.some((p) => parseCount(counts[p.id]) === "big")
          ? `${MAX_STOCK_QUANTITY_MESSAGE} Fix the boxes marked in red.`
          : "Some counts are not whole numbers. Fix the boxes marked in red."
      );
      return;
    }
    const list = products
      .map((p) => ({ productId: p.id, counted: parseCount(counts[p.id]) }))
      .filter((c): c is { productId: string; counted: number } => typeof c.counted === "number");
    if (list.length === 0) {
      setError("Type a count for at least one item.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/stock-entries/count", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ counts: list }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the stock count.");
      const parts = [
        data.added > 0 ? `${data.added} pieces added` : "",
        data.removed > 0 ? `${data.removed} pieces removed` : "",
      ].filter(Boolean);
      setNotice(
        `Saved ${list.length} item${list.length === 1 ? "" : "s"}.` +
          (parts.length ? ` ${parts.join(", ")}.` : " No change: the counts matched.")
      );
      setCounts({});
      setReloadKey((k) => k + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the stock count.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (authLoading) return <div className="py-12 text-center text-sm text-slate-500">Loading…</div>;

  if (!canEnter) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You cannot change stock. Ask the owner to give you access.
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1200px] mx-auto">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2.5">
          <ClipboardCheck className="w-6 h-6 text-blue-700" />
          Stock count
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Count the good pieces in the godown and type the number next to each item. Leave an item blank if you did not
          count it. Then press &ldquo;Save counts&rdquo; at the bottom.
        </p>
        <p className="text-sm text-slate-500 mt-1">
          Do not count pieces out on rent or damaged pieces. Mark damaged pieces in{" "}
          <Link href="/inventory/stock-entry" className="font-semibold text-blue-700 underline">Stock entry</Link>.
        </p>
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
          Just bought items? Enter them in{" "}
          <Link href="/purchases" className="font-semibold underline">Purchase entry</Link> first, then count.
        </p>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Close" className="text-rose-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800 flex items-start justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {notice}
          </span>
          <button onClick={() => setNotice(null)} aria-label="Close" className="text-emerald-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-wrap items-center gap-3">
        <label className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-3.5 text-slate-500" />
          <input
            type="text"
            placeholder="Find an item"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-11 bg-white border border-slate-300 rounded-lg pl-9 pr-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
          />
        </label>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyZero} onChange={(e) => setOnlyZero(e.target.checked)} className="w-4 h-4" />
          Only items showing 0
        </label>
      </div>

      <div className="bg-white rounded-xl overflow-hidden border border-slate-200">
        <div className="overflow-x-auto">
          <table className="cards w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="py-3 px-3 sm:px-4 font-medium">Item</th>
                <th className="py-3 px-3 font-medium hidden sm:table-cell">Category</th>
                <th className="py-3 px-2 sm:px-3 font-medium text-right">In godown</th>
                <th className="py-3 px-3 font-medium text-right hidden sm:table-cell">On rent</th>
                <th className="py-3 px-3 font-medium text-center w-28 sm:w-40">You counted</th>
                <th className="py-3 px-4 font-medium text-right w-28 hidden sm:table-cell">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
                    Loading items…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">No items match.</td>
                </tr>
              ) : (
                rows.map((p, i) => {
                  const c = parseCount(counts[p.id]);
                  const diff = typeof c === "number" ? c - p.availableQuantity : 0;
                  // More counted than the app shows while pieces are out on rent: maybe a return was not entered yet.
                  const checkReturns = diff > 0 && (p.rentedQuantity || 0) > 0;
                  const changeText = c === "bad" ? (
                          <span className="text-rose-700">Whole number</span>
                        ) : c === "big" ? (
                          <span className="text-rose-700">Too big</span>
                        ) : typeof c === "number" ? (
                          diff > 0 ? (
                            <span className="text-emerald-700">+{diff}</span>
                          ) : diff < 0 ? (
                            <span className="text-rose-700">−{-diff}</span>
                          ) : (
                            <span className="text-slate-500">Same</span>
                          )
                        ) : null;
                  return (
                    <tr key={p.id} className={typeof c === "number" ? "bg-blue-50/40" : undefined}>
                      <td className="card-title py-2 px-3 sm:px-4">
                        <div className="font-medium text-slate-900 break-words">{p.name}</div>
                        {p.sizeSpec && <div className="text-xs text-slate-500">{p.sizeSpec}</div>}
                        {checkReturns && (
                          <div className="text-xs font-medium text-amber-800 mt-0.5">Have all returns been entered?</div>
                        )}
                      </td>
                      <td data-label="Category" className="py-2 px-3 text-slate-600 hidden sm:table-cell">{categoryOf(p)}</td>
                      <td data-label="In godown" className="py-2 px-2 sm:px-3 text-right tabular-nums text-slate-900">{p.availableQuantity}</td>
                      <td data-label="On rent" className="py-2 px-3 text-right tabular-nums text-slate-500 hidden sm:table-cell">{p.rentedQuantity || ""}</td>
                      <td data-label="You counted" className="py-2 px-3 text-center">
                        <input
                          type="text"
                          inputMode="numeric"
                          data-count-index={i}
                          aria-label={`Counted pieces of ${p.name}`}
                          value={counts[p.id] ?? ""}
                          onChange={(e) => setCounts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              focusNext(i);
                            }
                          }}
                          className={`w-28 h-10 text-center text-base tabular-nums rounded-lg border bg-white focus:outline-none focus:ring-4 ${
                            c === "bad" || c === "big"
                              ? "border-rose-500 focus:ring-rose-100"
                              : "border-slate-300 focus:border-blue-600 focus:ring-blue-100"
                          }`}
                        />
                        {/* Phones have no Change column: the change shows under the box */}
                        <div className="sm:hidden text-sm tabular-nums font-medium">{changeText}</div>
                      </td>
                      <td data-label="Change" className="py-2 px-4 text-right tabular-nums font-medium hidden sm:table-cell">{changeText}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="sticky bottom-[calc(var(--tab-bar)+0.5rem)] lg:bottom-4 z-20 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-700">
            {summary.items === 0 && summary.bad === 0 ? (
              "No counts typed yet."
            ) : (
              <>
                <span className="font-semibold">{summary.items}</span> item{summary.items === 1 ? "" : "s"} counted
                {summary.add > 0 && <span className="text-emerald-700"> · {summary.add} pieces to add</span>}
                {summary.remove > 0 && <span className="text-rose-700"> · {summary.remove} pieces to remove</span>}
                {summary.bad > 0 && <span className="text-rose-700"> · {summary.bad} box{summary.bad === 1 ? "" : "es"} to fix</span>}
              </>
            )}
          </div>
          <button
            type="button"
            onClick={save}
            disabled={saving || summary.items === 0}
            className="inline-flex items-center gap-2 h-12 px-8 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-lg font-medium disabled:opacity-50 transition-colors"
          >
            {saving && <Loader2 className="w-5 h-5 animate-spin" />}
            {saving ? "Saving…" : "Save counts"}
          </button>
        </div>
      </div>
    </div>
  );
}
