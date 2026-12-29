"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, Boxes, ClipboardList, Loader2, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import SearchableSelect from "@/components/ui/SearchableSelect";
import type { Product } from "@/lib/types";
import type { ManualStockEntryType, StockEntry, StockEntryType } from "@/lib/types/modules";
import { STOCK_ENTRY_EFFECT, STOCK_ENTRY_LABEL } from "@/lib/types/modules";
import { challanWords } from "@/lib/utils/challanWords";
import { MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";

type EntryType = ManualStockEntryType;

const TYPE_BADGE: Record<StockEntryType, string> = {
  STOCK_IN: "bg-emerald-50 text-emerald-700 border-emerald-200",
  STOCK_OUT: "bg-rose-50 text-rose-700 border-rose-200",
  PURCHASE: "bg-blue-50 text-blue-700 border-blue-200",
  REPAIRED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  FOUND: "bg-emerald-50 text-emerald-700 border-emerald-200",
  SCRAP_DAMAGED: "bg-amber-50 text-amber-800 border-amber-200",
  WRITE_OFF_MISSING: "bg-amber-50 text-amber-800 border-amber-200",
  MARK_DAMAGED: "bg-amber-50 text-amber-800 border-amber-200",
};

/** The choices on the form: button text, note box text and the main button. */
const CHOICES: Record<EntryType, { button: string; noteLabel: string; placeholder: string; save: string }> = {
  STOCK_IN: { button: "Stock in (add)", noteLabel: "Note", placeholder: "e.g. Opening stock, new pieces", save: "Add stock" },
  STOCK_OUT: { button: "Stock out (remove)", noteLabel: "Reason *", placeholder: "e.g. Sold, given back to vendor", save: "Remove stock" },
  MARK_DAMAGED: { button: "Damaged in godown (ready → damaged)", noteLabel: "Note", placeholder: "e.g. Broken leg found in godown", save: "Mark as damaged" },
  REPAIRED: { button: "Repaired (damaged → ready)", noteLabel: "Note", placeholder: "e.g. Welded, repainted", save: "Mark as repaired" },
  FOUND: { button: "Missing piece came back (missing → ready)", noteLabel: "Note", placeholder: "e.g. Came back from site", save: "Mark as back" },
  SCRAP_DAMAGED: { button: "Scrap damaged", noteLabel: "Note", placeholder: "e.g. Broken beyond repair", save: "Scrap pieces" },
  WRITE_OFF_MISSING: { button: "Write off missing", noteLabel: "Note", placeholder: "e.g. Lost, customer paid for it", save: "Write off pieces" },
};

/** + when the entry puts pieces back to ready / adds stock, − when pieces leave. */
const entrySign = (t: StockEntryType) => {
  const fx = STOCK_ENTRY_EFFECT[t] || STOCK_ENTRY_EFFECT.STOCK_IN;
  return (fx.available !== 0 ? fx.available : fx.owned) < 0 ? -1 : 1;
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
        if (cancelled || !Array.isArray(data)) return;
        setProducts(data);
        // Opened from an item's page (?item=): that item is already chosen
        const item = new URLSearchParams(window.location.search).get("item");
        if (item && data.some((p: Product) => p.id === item)) setProductId((was) => was || item);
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
          label: `${p.name}${p.sizeSpec ? " – " + p.sizeSpec : ""}`,
          hint:
            `Owned ${p.totalOwnedQuantity} · In godown ${p.availableQuantity}` +
            (p.damagedQuantity > 0 ? ` · Damaged ${p.damagedQuantity}` : "") +
            (p.missingQuantity > 0 ? ` · Missing ${p.missingQuantity}` : ""),
          searchText: `${p.sizeSpec || ""} ${p.alias || ""} ${p.sku || ""} ${p.categoryName || ""}`,
        })),
    [products]
  );

  const product = products.find((p) => p.id === productId);
  const qty = Math.floor(Number(quantity) || 0);
  const effect = STOCK_ENTRY_EFFECT[entryType];
  const choice = CHOICES[entryType];
  const goesDown = entrySign(entryType) < 0;
  // Most pieces this entry can take: ready pieces for Stock out, damaged / missing pieces for those choices.
  const limit = !product
    ? null
    : effect.available < 0
      ? product.availableQuantity
      : effect.damaged < 0
        ? product.damagedQuantity || 0
        : effect.missing < 0
          ? product.missingQuantity || 0
          : null;
  const tooMany = limit !== null && qty > limit;
  const limitMessage = !product
    ? ""
    : effect.available < 0
      ? `Only ${limit} ${product.name} are in the godown (the rest are out on rent or damaged). You can remove at most ${limit}.`
      : effect.damaged < 0
        ? limit === 0
          ? `No ${product.name} are marked damaged.`
          : `Only ${limit} ${product.name} are marked damaged. You can enter at most ${limit}.`
        : limit === 0
          ? `No ${product.name} are marked missing.`
          : `Only ${limit} ${product.name} are marked missing. You can enter at most ${limit}.`;
  const after = (now: number, perPiece: number) => Math.max(0, now + perPiece * qty);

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
      setError("Enter a reason for removing stock (for example: sold, given back to vendor).");
      return;
    }
    if (tooMany) {
      setError(limitMessage);
      return;
    }
    if (qty > MAX_STOCK_QUANTITY) {
      setError(MAX_STOCK_QUANTITY_MESSAGE);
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
      const itemName = data.productName || product.name;
      const doneText: Record<EntryType, string> = {
        STOCK_IN: `Added ${qty} ${itemName}. Owned stock is now ${data.stockAfter}.`,
        STOCK_OUT: `Removed ${qty} ${itemName}. Owned stock is now ${data.stockAfter}.`,
        MARK_DAMAGED: `${qty} ${itemName} moved from ready to rent to damaged.`,
        REPAIRED: `${qty} ${itemName} moved from damaged to ready to rent.`,
        FOUND: `${qty} ${itemName} moved from missing to ready to rent.`,
        SCRAP_DAMAGED: `${qty} damaged ${itemName} scrapped. Owned stock is now ${data.stockAfter}.`,
        WRITE_OFF_MISSING: `${qty} missing ${itemName} written off. Owned stock is now ${data.stockAfter}.`,
      };
      setNotice(doneText[entryType]);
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

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view stock entries.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <ClipboardList className="w-6 h-6 text-blue-600" />
            Stock entry
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Add or remove stock, and sort out damaged or missing pieces. Purchases added to stock also appear here.
          </p>
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
            Bought new items with a bill? Enter them in{" "}
            <Link href="/purchases" className="font-semibold underline">Purchase entry</Link>. It adds them to stock for you, so do not add them here again.
          </p>
          <p className="text-sm text-slate-600 mt-2">
            Counting many items at once? Use{" "}
            <Link href="/inventory/stock-count" className="font-semibold text-blue-700 underline">Stock count</Link>: type every count on one page and save once.
          </p>
        </div>
        <Link
          href="/inventory/products"
          className="text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Boxes className="w-3.5 h-3.5" /> All items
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
          <div className="space-y-2" role="radiogroup" aria-label="Entry type">
            {(
              [
                ["New or removed stock", ["STOCK_IN", "STOCK_OUT"]],
                ["Damaged or missing pieces", ["MARK_DAMAGED", "REPAIRED", "FOUND", "SCRAP_DAMAGED", "WRITE_OFF_MISSING"]],
              ] as [string, EntryType[]][]
            ).map(([groupLabel, types]) => (
              <div key={groupLabel} className="flex flex-wrap items-center gap-2">
                <span className="w-full sm:w-44 text-slate-500 font-semibold">{groupLabel}</span>
                {types.map((t) => {
                  const down = entrySign(t) < 0;
                  const on = entryType === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setEntryType(t)}
                      className={`px-4 py-2 rounded-lg font-semibold border flex items-center gap-1.5 ${
                        on
                          ? down
                            ? "bg-rose-600 text-white border-rose-600"
                            : "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      {down ? <ArrowUpFromLine className="w-3.5 h-3.5" /> : <ArrowDownToLine className="w-3.5 h-3.5" />}
                      {CHOICES[t].button}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1 md:col-span-2">
              <span className="font-semibold text-slate-700">Product *</span>
              <SearchableSelect
                options={productOptions}
                value={productId}
                onChange={setProductId}
                placeholder="Choose product"
                searchPlaceholder="Type item name or size…"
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
                max={limit !== null ? limit : MAX_STOCK_QUANTITY}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className={`w-full bg-white border rounded-lg px-3 py-2 text-slate-900 ${tooMany ? "border-rose-400" : "border-slate-300"}`}
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{choice.noteLabel}</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={choice.placeholder}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>
          {entryType === "STOCK_OUT" && (
            <p className="text-slate-500">
              Broken or lost pieces? Use <span className="font-semibold">Scrap damaged</span> or{" "}
              <span className="font-semibold">Write off missing</span> instead, so good pieces stay in stock.
            </p>
          )}

          {product && (
            <div className={`p-3 rounded-lg border ${tooMany ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-slate-50 border-slate-200 text-slate-700"}`}>
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                {(
                  [
                    ["Owned", product.totalOwnedQuantity || 0, effect.owned, true],
                    ["In godown", product.availableQuantity || 0, effect.available, true],
                    ["Damaged", product.damagedQuantity || 0, effect.damaged, (product.damagedQuantity || 0) > 0 || effect.damaged !== 0],
                    ["Missing", product.missingQuantity || 0, effect.missing, (product.missingQuantity || 0) > 0 || effect.missing !== 0],
                  ] as [string, number, number, boolean][]
                )
                  .filter(([, , , show]) => show)
                  .map(([label, nowCount, perPiece]) => (
                    <span key={label}>
                      {label}: <span className="font-semibold font-mono">{nowCount}</span>
                      {qty > 0 && !tooMany && perPiece !== 0 && (
                        <>
                          {" "}
                          → <span className="font-semibold font-mono">{after(nowCount, perPiece)}</span>
                        </>
                      )}
                    </span>
                  ))}
                {product.rentedQuantity > 0 && <span className="text-slate-500">(On rent {product.rentedQuantity})</span>}
              </div>
              {tooMany && <div className="mt-1 font-semibold">{limitMessage}</div>}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || tooMany}
              className={`text-xs font-semibold px-4 py-2 rounded-lg text-white flex items-center gap-1.5 disabled:opacity-60 ${
                goesDown ? "bg-rose-600 hover:bg-rose-500" : "bg-emerald-600 hover:bg-emerald-500"
              }`}
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {choice.save}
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
            searchPlaceholder="Type item name or size…"
            clearLabel="All products"
            ariaLabel="Filter by product"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by entry type"
          className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs md:w-48"
        >
          <option value="">All entries</option>
          <option value="STOCK_IN">Stock in</option>
          <option value="STOCK_OUT">Stock out</option>
          <option value="PURCHASE">Purchases</option>
          <option value="MARK_DAMAGED">Damaged in godown</option>
          <option value="REPAIRED">Repaired</option>
          <option value="FOUND">Missing piece came back</option>
          <option value="SCRAP_DAMAGED">Scrapped (damaged)</option>
          <option value="WRITE_OFF_MISSING">Written off (missing)</option>
        </select>
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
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
        <table className="cards w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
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
                <td colSpan={7} className="py-8 text-center text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-500">
                  {entries.length === 0 ? "No stock entries yet." : "No entries match the filter."}
                </td>
              </tr>
            ) : (
              visible.map((e) => {
                const badge = {
                  label: STOCK_ENTRY_LABEL[e.entryType] || e.entryType,
                  cls: TYPE_BADGE[e.entryType] || TYPE_BADGE.STOCK_IN,
                };
                const out = entrySign(e.entryType) < 0;
                return (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td data-label="Date" className="py-3 px-3 text-slate-600 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                    <td className="card-title py-3 px-3 font-semibold text-slate-900">{e.productName}</td>
                    <td data-label="Type" className="py-3 px-3">
                      <span className={`text-2xs px-2 py-0.5 rounded-full font-semibold border ${badge.cls}`}>{badge.label}</span>
                    </td>
                    <td data-label="Quantity" className={`card-side py-3 px-3 text-right font-mono font-semibold ${out ? "text-rose-700" : "text-emerald-700"}`}>
                      {out ? "−" : "+"}
                      {e.quantity}
                    </td>
                    <td data-label="Owned before → after" className="py-3 px-3 text-center font-mono text-slate-700">
                      {e.stockBefore} → {e.stockAfter}
                    </td>
                    <td data-label="Reason / reference" className="py-3 px-3 text-slate-700">
                      {e.referenceType === "PURCHASE" && e.referenceId ? (
                        <Link href={`/purchases?open=${e.referenceId}`} className="text-blue-600 hover:underline font-semibold mr-1">
                          {e.referenceLabel || "Purchase"}
                        </Link>
                      ) : null}
                      {challanWords(e.notes || "") || (e.referenceType ? "" : "—")}
                    </td>
                    <td data-label="By" className="py-3 px-3 text-slate-500">{e.createdBy || "—"}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {entries.length >= 500 && <p className="p-2 text-xs text-slate-500 text-center">Showing the latest 500 entries. Choose a product to narrow the list.</p>}
      </div>
    </div>
  );
}
