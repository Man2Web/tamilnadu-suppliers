"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, Boxes, ClipboardList, Loader2, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import SearchableSelect from "@/components/ui/SearchableSelect";
import type { Product } from "@/lib/types";
import type { StockEntry } from "@/lib/types/modules";

type EntryType = "STOCK_IN" | "STOCK_OUT";

const TYPE_BADGE: Record<string, { label: string; cls: string }> = {
  STOCK_IN: { label: "Stock in", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  STOCK_OUT: { label: "Stock out", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  PURCHASE: { label: "Purchase", cls: "bg-blue-50 text-blue-700 border-blue-200" },
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function StockEntryPage() {
  const { hasPermission, loading: authLoading } = useAuth();
  const canView = [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.stockEntry].some((p) => hasPermission(p));
  const canEnter = ROUTE_PERMISSIONS.stockEntry.some((p) => hasPermission(p));

  const [products, setProducts] = useState<Product[]>([]);
  const [entries, setEntries] = useState<StockEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [productFilter, setProductFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [search, setSearch] = useState("");

  const [productId, setProductId] = useState("");
  const [entryType, setEntryType] = useState<EntryType>("STOCK_IN");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/products", { credentials: "include" })
      .then((r) => r.json().catch(() => []))
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setProducts(data);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    const url = productFilter ? `/api/stock-entries?productId=${encodeURIComponent(productFilter)}` : "/api/stock-entries";
    fetch(url, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load stock entries.");
        setEntries(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, productFilter]);

  const productOptions = useMemo(
    () =>
      products
        .filter((p) => p.isActive !== false)
        .map((p) => ({
          value: p.id,
          label: p.name,
          hint: `Owned ${p.totalOwnedQuantity} · In godown ${p.availableQuantity}`,
          searchText: `${p.alias || ""} ${p.sku || ""} ${p.categoryName || ""}`,
        })),
    [products]
  );

  const product = products.find((p) => p.id === productId);
  const qty = Math.floor(Number(quantity) || 0);
  const tooMany = entryType === "STOCK_OUT" && product ? qty > product.availableQuantity : false;
  const sign = entryType === "STOCK_OUT" ? -1 : 1;

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return entries.filter(
      (e) =>
        (!typeFilter || e.entryType === typeFilter) &&
        (!needle || `${e.productName} ${e.notes || ""} ${e.referenceLabel || ""} ${e.createdBy || ""}`.toLowerCase().includes(needle))
    );
  }, [entries, typeFilter, search]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) {
      setError("Choose a product.");
      return;
    }
    if (qty < 1) {
      setError("Quantity must be at least 1.");
      return;
    }
    if (entryType === "STOCK_OUT" && !notes.trim()) {
      setError("Enter a reason for removing stock (for example: sold, scrapped, returned to vendor).");
      return;
    }
    if (tooMany) {
      setError(`Only ${product.availableQuantity} ${product.name} are in the godown. You can remove at most ${product.availableQuantity}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/stock-entries", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, entryType, quantity: qty, notes: notes.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the stock entry.");
      setNotice(
        `${entryType === "STOCK_IN" ? "Added" : "Removed"} ${qty} ${data.productName || product.name}. Owned stock is now ${data.stockAfter}.`
      );
      setQuantity("");
      setNotes("");
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-400">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view stock entries.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <ClipboardList className="w-6 h-6 text-blue-600" />
            Stock Entry
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Add new stock or remove stock that is sold, scrapped or returned. Purchases added to stock also appear here.
          </p>
        </div>
        <Link
          href="/inventory/availability"
          className="text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Boxes className="w-3.5 h-3.5" /> Stock availability
        </Link>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss" className="text-rose-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-start justify-between gap-2">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-emerald-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {canEnter && (
        <form onSubmit={save} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Entry type">
            <button
              type="button"
              role="radio"
              aria-checked={entryType === "STOCK_IN"}
              onClick={() => setEntryType("STOCK_IN")}
              className={`px-4 py-2 rounded-lg font-semibold border flex items-center gap-1.5 ${
                entryType === "STOCK_IN" ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
              }`}
            >
              <ArrowDownToLine className="w-3.5 h-3.5" /> Stock in (add)
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={entryType === "STOCK_OUT"}
              onClick={() => setEntryType("STOCK_OUT")}
              className={`px-4 py-2 rounded-lg font-semibold border flex items-center gap-1.5 ${
                entryType === "STOCK_OUT" ? "bg-rose-600 text-white border-rose-600" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" /> Stock out (remove)
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1 md:col-span-2">
              <span className="font-semibold text-slate-700">Product *</span>
              <SearchableSelect
                options={productOptions}
                value={productId}
                onChange={setProductId}
                placeholder="Choose product"
                searchPlaceholder="Type product name…"
                ariaLabel="Product"
                required
              />
            </div>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Quantity *</span>
              <input
                type="number"
                min={1}
                step="1"
                max={entryType === "STOCK_OUT" && product ? product.availableQuantity : undefined}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className={`w-full bg-white border rounded-lg px-3 py-2 text-slate-900 ${tooMany ? "border-rose-400" : "border-slate-300"}`}
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{entryType === "STOCK_OUT" ? "Reason *" : "Note"}</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={entryType === "STOCK_OUT" ? "e.g. Broken beyond repair, scrapped" : "e.g. Opening stock, found in godown"}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>

          {product && (
            <div className={`p-3 rounded-lg border ${tooMany ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-slate-50 border-slate-200 text-slate-700"}`}>
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <span>
                  Owned: <span className="font-bold font-mono">{product.totalOwnedQuantity}</span>
                  {qty > 0 && !tooMany && (
                    <>
                      {" "}
                      → <span className="font-bold font-mono">{Math.max(0, product.totalOwnedQuantity + sign * qty)}</span>
                    </>
                  )}
                </span>
                <span>
                  In godown: <span className="font-bold font-mono">{product.availableQuantity}</span>
                  {qty > 0 && !tooMany && (
                    <>
                      {" "}
                      → <span className="font-bold font-mono">{Math.max(0, product.availableQuantity + sign * qty)}</span>
                    </>
                  )}
                </span>
                {(product.rentedQuantity > 0 || product.damagedQuantity > 0) && (
                  <span className="text-slate-500">
                    (On rent {product.rentedQuantity}
                    {product.damagedQuantity > 0 ? `, damaged ${product.damagedQuantity}` : ""})
                  </span>
                )}
              </div>
              {tooMany && (
                <div className="mt-1 font-semibold">
                  Only {product.availableQuantity} are in the godown (the rest are out on rent or damaged). You can remove at most {product.availableQuantity}.
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || tooMany}
              className={`text-xs font-semibold px-4 py-2 rounded-lg text-white flex items-center gap-1.5 disabled:opacity-60 ${
                entryType === "STOCK_OUT" ? "bg-rose-600 hover:bg-rose-500" : "bg-emerald-600 hover:bg-emerald-500"
              }`}
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {entryType === "STOCK_OUT" ? "Remove stock" : "Add stock"}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col md:flex-row gap-3 shadow-xs">
        <div className="md:w-72">
          <SearchableSelect
            options={productOptions}
            value={productFilter}
            onChange={setProductFilter}
            placeholder="All products"
            searchPlaceholder="Type product name…"
            clearLabel="All products"
            ariaLabel="Filter by product"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by entry type"
          className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs md:w-40"
        >
          <option value="">All entries</option>
          <option value="STOCK_IN">Stock in</option>
          <option value="STOCK_OUT">Stock out</option>
          <option value="PURCHASE">Purchases</option>
        </select>
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product, reason, purchase no. or user…"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
      </div>

      <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 uppercase tracking-wider text-[11px]">
              <th className="py-3 px-3">Date</th>
              <th className="py-3 px-3">Product</th>
              <th className="py-3 px-3">Type</th>
              <th className="py-3 px-3 text-right">Quantity</th>
              <th className="py-3 px-3 text-center">Owned before → after</th>
              <th className="py-3 px-3">Reason / reference</th>
              <th className="py-3 px-3">By</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  {entries.length === 0 ? "No stock entries yet." : "No entries match the filter."}
                </td>
              </tr>
            ) : (
              visible.map((e) => {
                const badge = TYPE_BADGE[e.entryType] || TYPE_BADGE.STOCK_IN;
                const out = e.entryType === "STOCK_OUT";
                return (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                    <td className="py-3 px-3 font-semibold text-slate-900">{e.productName}</td>
                    <td className="py-3 px-3">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${badge.cls}`}>{badge.label}</span>
                    </td>
                    <td className={`py-3 px-3 text-right font-mono font-bold ${out ? "text-rose-700" : "text-emerald-700"}`}>
                      {out ? "−" : "+"}
                      {e.quantity}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-slate-700">
                      {e.stockBefore} → {e.stockAfter}
                    </td>
                    <td className="py-3 px-3 text-slate-700">
                      {e.referenceType === "PURCHASE" && e.referenceId ? (
                        <Link href={`/purchases?open=${e.referenceId}`} className="text-blue-600 hover:underline font-semibold mr-1">
                          {e.referenceLabel || "Purchase"}
                        </Link>
                      ) : null}
                      {e.notes || (e.referenceType ? "" : "—")}
                    </td>
                    <td className="py-3 px-3 text-slate-500">{e.createdBy || "—"}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {entries.length >= 500 && <p className="p-2 text-[11px] text-slate-500 text-center">Showing the latest 500 entries. Choose a product to narrow the list.</p>}
      </div>
    </div>
  );
}
