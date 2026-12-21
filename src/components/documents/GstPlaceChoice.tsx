"use client";

import React from "react";
import { INDIAN_STATES } from "@/lib/calculations/financial";

/** Chosen "Other state (IGST)" but no state picked yet. Saving is refused until a state is chosen. */
export const OTHER_STATE_PENDING = "__other_state__";

/**
 * GST for a quotation or bill: same state as the company (CGST + SGST) or another state (IGST).
 * `value` is the state of the place of supply. Picking "Other state" asks for the customer's state.
 */
export default function GstPlaceChoice({
  companyState,
  value,
  onChange,
  idPrefix,
}: {
  companyState?: string | null;
  value: string;
  onChange: (state: string) => void;
  idPrefix: string;
}) {
  const home = companyState || "Tamil Nadu";
  const other = !!value && value !== home;
  const picked = value === OTHER_STATE_PENDING ? "" : value;
  const btn = (on: boolean) =>
    `flex-1 min-h-14 px-3 py-2 rounded-lg border-2 text-left transition-colors ${
      on ? "border-blue-700 bg-blue-50 text-blue-900" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
    }`;

  return (
    <fieldset>
      <legend className="block text-sm font-medium text-slate-700 mb-1">GST</legend>
      <div className="flex gap-2">
        <button type="button" aria-pressed={!other} onClick={() => onChange(home)} className={btn(!other)}>
          <span className="block text-base font-medium">Same state</span>
          <span className="block text-sm">CGST + SGST</span>
        </button>
        <button type="button" aria-pressed={other} onClick={() => !other && onChange(OTHER_STATE_PENDING)} className={btn(other)}>
          <span className="block text-base font-medium">Other state</span>
          <span className="block text-sm">IGST</span>
        </button>
      </div>
      {other && (
        <div className="mt-2">
          <label htmlFor={`${idPrefix}-igst-state`} className="block text-sm font-medium text-slate-700 mb-1">
            Customer&rsquo;s state
          </label>
          <select
            id={`${idPrefix}-igst-state`}
            value={picked}
            onChange={(e) => onChange(e.target.value || OTHER_STATE_PENDING)}
            className={`w-full h-11 bg-white border rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100 ${
              picked ? "border-slate-300" : "border-amber-500"
            }`}
          >
            <option value="">Choose state</option>
            {picked && !INDIAN_STATES.includes(picked) && <option value={picked}>{picked}</option>}
            {INDIAN_STATES.filter((st) => st !== home).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>
      )}
    </fieldset>
  );
}
