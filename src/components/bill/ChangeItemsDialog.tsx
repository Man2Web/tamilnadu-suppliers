"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import type { Product } from "@/lib/types";

type Line = {
  key: string;
  id?: string;
  productId: string;
  itemName: string;
  sizeSpec?: string;
  quantity: string;
  unitPrice: string;
  days: number;
};

type BillLine = { id: string; productId?: string | null; itemName: string; sizeSpec?: string | null; quantity: number; unitPrice: number; days?: number };

/**
 * "Change items" on a saved bill: change how many and the rate, remove an item, or add a new one.
 * The server works out the new total; pieces already sent stay on the bill.
 */
export default function ChangeItemsDialog({
  billId,
  customerId,
  billDays,
  lines,
  sentByProduct,
  onClose,
  onSaved,
}: {
  billId: string;
  customerId?: string | null;
  billDays: number;
  lines: BillLine[];
  sentByProduct: Map<string, number>;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { fetchWithAuth } = useAuth();
  const [rows, setRows] = useState<Line[]>(() =>
    lines.map((l) => ({
      key: l.id,
      id: l.id,
      productId: l.productId || "",
      itemName: l.itemName,
      sizeSpec: l.sizeSpec || "",
      quantity: String(l.quantity ?? ""),
      unitPrice: String(l.unitPrice ?? ""),
      days: Math.max(1, Number(l.days || billDays) || 1),
    }))
  );
  const [products, setProducts] = useState<Product[]>([]);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [picking, setPicking] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchWithAuth("/api/products")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setProducts(Array.isArray(d) ? d : []))
      .catch(() => setProducts([]));
    if (customerId) {
      fetchWithAuth(`/api/customer-rates?customerId=${encodeURIComponent(customerId)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => {
          const m: Record<string, number> = {};
          if (Array.isArray(d)) for (const r of d) m[r.productId] = Number(r.rate) || 0;
          setRates(m);
        })
        .catch(() => setRates({}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const options = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: `${p.name}${p.sizeSpec ? ` (${p.sizeSpec})` : ""} - ₹${rates[p.id] ?? p.defaultRentalRate}/${p.unit}`,
        searchText: p.sizeSpec || "",
        hint: `${Number(p.availableQuantity || 0)} in godown`,
      })),
    [products, rates]
  );

  // Pieces of each item on the bill after this change (an item may be on two lines)
  const onBill = (productId: string, without?: string) =>
    rows.filter((r) => r.productId === productId && r.key !== without).reduce((s, r) => s + (Number(r.quantity) || 0), 0);

  const addItem = (productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    setRows((prev) => [
      ...prev,
      {
        key: `new-${productId}-${Date.now()}`,
        productId: p.id,
        itemName: p.name,
        sizeSpec: p.sizeSpec || "",
        quantity: "1",
        unitPrice: String(rates[p.id] ?? p.defaultRentalRate ?? 0),
        days: billDays,
      },
    ]);
    setPicking("");
  };

  const update = (key: string, field: "quantity" | "unitPrice", value: string) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  const itemsTotal = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0) * r.days, 0);

  const save = async () => {
    setError(null);
    if (rows.length === 0) {
      setError("A bill needs at least one item. To drop every item, cancel the bill instead.");
      return;
    }
    for (const r of rows) {
      const q = Number(r.quantity);
      if (!Number.isInteger(q) || q < 1) {
        setError(`Type a whole number of 1 or more for ${r.itemName}.`);
        return;
      }
      if (!(Number(r.unitPrice) >= 0) || r.unitPrice.trim() === "") {
        setError(`Type the rate for ${r.itemName}.`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${billId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: rows.map((r) => (r.id ? { id: r.id, quantity: Number(r.quantity), unitPrice: Number(r.unitPrice) } : { productId: r.productId, quantity: Number(r.quantity), unitPrice: Number(r.unitPrice) })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the items. Try again.");
      await onSaved();
    } catch (e: any) {
      setError(e?.message || "Could not save the items. Try again.");
      setSaving(false);
    }
  };

  const fieldCls =
    "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-right tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-900/40 p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="change-items-title">
      <div className="w-full max-w-4xl bg-white rounded-xl shadow-xl border border-slate-200">
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h2 id="change-items-title" className="text-xl font-semibold text-slate-900">
              Change items
            </h2>
            <p className="text-base text-slate-600 mt-1">Change how many, change the rate, remove an item, or add a new item. The bill total is worked out again when you save.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-2 text-slate-500 hover:text-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-4 overflow-x-auto">
          <table className="w-full text-left text-base">
            <thead>
              <tr className="text-sm text-slate-600 border-b border-slate-200">
                <th className="py-2 pr-3 font-medium">Item</th>
                <th className="py-2 px-2 font-medium text-right w-32">How many</th>
                <th className="py-2 px-2 font-medium text-right w-36">Rate / day (₹)</th>
                <th className="py-2 px-2 font-medium text-right w-32">Amount</th>
                <th className="py-2 pl-2 w-12">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const sent = sentByProduct.get(r.productId) || 0;
                // An item already sent stays on the bill: it can only be removed if another line still covers what was sent
                const canRemove = sent === 0 || onBill(r.productId, r.key) >= sent;
                const amount = (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0) * r.days;
                return (
                  <tr key={r.key}>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{r.itemName}</div>
                      <div className="text-sm text-slate-500">
                        {r.sizeSpec ? `${r.sizeSpec} · ` : ""}
                        {r.days} day{r.days === 1 ? "" : "s"}
                        {sent > 0 ? ` · ${sent} already sent` : ""}
                        {!r.id ? " · new" : ""}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <NumberInput value={r.quantity} min={sent > 0 ? sent : 1} onChange={(e) => update(r.key, "quantity", e.target.value)} className={fieldCls} aria-label={`How many ${r.itemName}`} />
                    </td>
                    <td className="py-2 px-2">
                      <NumberInput value={r.unitPrice} step="0.01" min={0} onChange={(e) => update(r.key, "unitPrice", e.target.value)} className={fieldCls} aria-label={`Rate for ${r.itemName}`} />
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums text-slate-900">{formatINR(amount)}</td>
                    <td className="py-2 pl-2 text-center">
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        disabled={!canRemove}
                        title={canRemove ? "Remove this item" : "Already sent, so it stays on the bill"}
                        aria-label={`Remove ${r.itemName}`}
                        className="h-10 w-10 inline-flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-2">
            <span className="text-base font-medium text-slate-800 inline-flex items-center gap-1.5 shrink-0">
              <Plus className="w-4 h-4" /> Add item
            </span>
            <div className="flex-1 max-w-xl">
              <SearchableSelect
                ariaLabel="Add item"
                value={picking}
                onChange={(v) => (v ? addItem(v) : setPicking(""))}
                placeholder="Choose item to add"
                searchPlaceholder="Type item name or size"
                emptyText="No item with that name"
                options={options}
              />
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="mx-6 mb-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-xl">
          <div className="text-base text-slate-700">
            Items total <span className="font-semibold text-slate-900 tabular-nums">{formatINR(itemsTotal)}</span>
            <span className="text-sm text-slate-500"> (before charges and GST)</span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="h-11 px-5 text-base font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="h-11 px-6 inline-flex items-center gap-2 text-base font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save items
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
