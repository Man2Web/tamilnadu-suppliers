"use client";

import React, { useState } from "react";
import { Loader2, X } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import type { Product } from "@/lib/types";
import { enterMovesToNextField } from "@/lib/utils/formKeys";

const fieldCls =
  "w-full h-12 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const labelCls = "block text-base text-slate-800 mb-1.5";

/** Small form to add a new stock item while filling a bill or order. The new item is picked on that line at once. */
export default function AddItemDialog({
  initialName,
  onClose,
  onAdded,
}: {
  initialName: string;
  onClose: () => void;
  onAdded: (product: Product, alreadyExisted: boolean) => void;
}) {
  const [name, setName] = useState(initialName);
  const [sizeSpec, setSizeSpec] = useState("");
  const [rate, setRate] = useState<number | "">("");
  const [quantity, setQuantity] = useState<number | "">("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setError(null);
    if (!name.trim()) return setError("Type the item name.");
    if (rate === "") return setError("Type the rent per day. Type 0 if there is no rent.");
    if (quantity === "") return setError("Type how many you have in stock.");
    setSaving(true);
    try {
      const res = await fetch("/api/products/quick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name, sizeSpec, rate: Number(rate), quantity: Number(quantity) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) throw new Error("You do not have permission to add items. Ask the owner.");
      if (!res.ok) throw new Error(data.error || "Could not add the item. Please try again.");
      onAdded(data.product as Product, Boolean(data.existing));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the item.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" role="dialog" aria-modal="true" aria-labelledby="add-item-title">
      {/* A separate form, so Enter here never saves the bill behind it */}
      <form onSubmit={save} onKeyDown={enterMovesToNextField} className="w-full max-w-lg bg-white rounded-xl shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id="add-item-title" className="text-lg font-semibold text-slate-900">
            Add new item
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="new-item-name">
              Item name
            </label>
            <input id="new-item-name" autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Plastic chair (white)" className={fieldCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="new-item-size">
              Size <span className="text-sm text-slate-500">(if any)</span>
            </label>
            <input id="new-item-size" value={sizeSpec} maxLength={60} onChange={(e) => setSizeSpec(e.target.value)} placeholder="e.g. 20x40" className={fieldCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="new-item-rate">
              Rent per day (₹)
            </label>
            <NumberInput id="new-item-rate" min="0" step="0.01" value={rate} placeholder="0" onChange={(e) => setRate(e.target.value === "" ? "" : Math.max(0, Number(e.target.value) || 0))} className={`${fieldCls} tabular-nums`} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="new-item-qty">
              How many do we have?
            </label>
            <NumberInput id="new-item-qty" min="0" value={quantity} placeholder="0" onChange={(e) => setQuantity(e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={`${fieldCls} tabular-nums`} />
            <p className="mt-1 text-sm text-slate-500">This becomes the stock count for the new item.</p>
          </div>
          {error && (
            <div role="alert" className="sm:col-span-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base">
              {error}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-3 px-5 py-4 border-t border-slate-200">
          <button type="button" onClick={onClose} className="h-11 px-5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-base">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium disabled:opacity-60">
            {saving && <Loader2 className="w-5 h-5 animate-spin" />}
            {saving ? "Adding…" : "Add item"}
          </button>
        </div>
      </form>
    </div>
  );
}
