"use client";

import React, { useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import type { ExtraCharge } from "@/lib/extraCharges";
import { generateUuid } from "@/lib/utils/uuid";

const fieldCls =
  "w-full h-12 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const labelCls = "block text-base text-slate-800 mb-1.5";

type Money = { value: number; onChange: (n: number) => void };

/**
 * Charges on New order and Bill entry: transport, loading, labour, discount, and any charge staff name themselves
 * (for example "Generator rent"). Empty boxes mean no charge.
 */
export default function ChargesEditor({
  idPrefix,
  transport,
  loading,
  labour,
  discount,
  extra,
  onExtraChange,
}: {
  idPrefix: string;
  transport: Money;
  loading: Money;
  labour: Money;
  discount: Money;
  extra: ExtraCharge[];
  onExtraChange: (list: ExtraCharge[]) => void;
}) {
  // The row just added gets the cursor in its name box
  const focusNext = useRef<string | null>(null);

  const update = (id: string, patch: Partial<ExtraCharge>) => onExtraChange(extra.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const add = () => {
    const id = generateUuid();
    focusNext.current = id;
    onExtraChange([...extra, { id, label: "", amount: 0 }]);
  };
  const remove = (id: string) => onExtraChange(extra.filter((c) => c.id !== id));

  const moneyBox = (key: string, label: string, m: Money) => (
    <div>
      <label className={labelCls} htmlFor={`${idPrefix}-${key}`}>
        {label}
      </label>
      <NumberInput
        id={`${idPrefix}-${key}`}
        min="0"
        step="0.01"
        placeholder="0"
        value={m.value || ""}
        onChange={(e) => m.onChange(Math.max(0, Number(e.target.value) || 0))}
        className={`${fieldCls} tabular-nums`}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Charges</h2>
        <p className="text-sm text-slate-600">Leave a box empty if there is no charge.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {moneyBox("transport", "To and Fro (₹)", transport)}
        {moneyBox("loading", "Loading and Unloading (₹)", loading)}
        {moneyBox("labour", "Labour (₹)", labour)}
        {moneyBox("discount", "Discount (₹)", discount)}
      </div>

      {extra.length > 0 && (
        <div className="space-y-3">
          {extra.map((c, i) => (
            <div key={c.id} className="grid grid-cols-[1fr_140px_auto] sm:grid-cols-[1fr_200px_auto] gap-3 items-end">
              <div>
                <label className={labelCls} htmlFor={`${idPrefix}-x-name-${i}`}>
                  Charge name
                </label>
                <input
                  id={`${idPrefix}-x-name-${i}`}
                  ref={(el) => {
                    if (el && focusNext.current === c.id) {
                      focusNext.current = null;
                      el.focus();
                    }
                  }}
                  type="text"
                  value={c.label}
                  maxLength={80}
                  placeholder="e.g. Generator rent"
                  onChange={(e) => update(c.id, { label: e.target.value })}
                  className={fieldCls}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor={`${idPrefix}-x-amt-${i}`}>
                  Amount (₹)
                </label>
                <NumberInput
                  id={`${idPrefix}-x-amt-${i}`}
                  min="0"
                  step="0.01"
                  placeholder="0"
                  value={c.amount || ""}
                  onChange={(e) => update(c.id, { amount: Math.max(0, Number(e.target.value) || 0) })}
                  className={`${fieldCls} tabular-nums`}
                />
              </div>
              <button
                type="button"
                onClick={() => remove(c.id)}
                className="inline-flex items-center gap-1.5 h-12 px-3 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:border-rose-300 text-slate-700 hover:text-rose-700 text-base"
                aria-label={`Remove ${c.label || "this charge"}`}
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Remove</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={add}
        className="inline-flex items-center gap-2 h-11 px-4 rounded-lg border-2 border-blue-700 text-blue-800 bg-white hover:bg-blue-50 text-base font-medium transition-colors"
      >
        <Plus className="w-5 h-5" aria-hidden="true" />
        Add a charge
      </button>
    </div>
  );
}

/** A named charge with a name but no amount: the screen asks for the amount instead of dropping it silently. */
export function chargeMissingAmount(extra: ExtraCharge[]): ExtraCharge | undefined {
  return extra.find((c) => c.label.trim() && !(Number(c.amount) > 0));
}
