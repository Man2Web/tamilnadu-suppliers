"use client";

import React, { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import type { Bill } from "@/lib/types";

const fieldCls =
  "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const areaCls =
  "w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const labelCls = "block text-sm font-medium text-slate-700 mb-1";

/**
 * Change "Billed to" and "Shipped to" on one bill. Only this bill changes; the customer's saved details stay.
 * "Same as Billed to" leaves Shipped to empty, so the bill prints the Billed to name and address there.
 */
export default function BillPartiesDialog({
  bill,
  onClose,
  onSaved,
}: {
  bill: Bill;
  onClose: () => void;
  onSaved: (saved: Bill | null) => void | Promise<void>;
}) {
  const { fetchWithAuth } = useAuth();
  const [name, setName] = useState(bill.customerName || "");
  const [phone, setPhone] = useState(bill.customerPhone || "");
  const [address, setAddress] = useState(bill.customerAddress || "");
  const [gstin, setGstin] = useState(bill.customerGstin || "");
  const [sameAsBillTo, setSameAsBillTo] = useState(!bill.shipToName && !bill.shipToAddress);
  const [shipName, setShipName] = useState(bill.shipToName || "");
  const [shipAddress, setShipAddress] = useState(bill.shipToAddress || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const save = async () => {
    if (!name.trim()) {
      setError("Type the Billed to name.");
      return;
    }
    if (!sameAsBillTo && !shipName.trim() && !shipAddress.trim()) {
      setError("Type the Shipped to name or address, or tick Same as Billed to.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/parties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: name,
          customerPhone: phone,
          customerAddress: address,
          customerGstin: gstin,
          shipToName: sameAsBillTo ? "" : shipName,
          shipToAddress: sameAsBillTo ? "" : shipAddress,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The details could not be saved.");
      await onSaved(data.bill || null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" role="dialog" aria-modal="true" aria-labelledby="bill-parties-title">
      <div className="w-full max-w-3xl bg-white rounded-xl shadow-xl border border-slate-200 my-4">
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h2 id="bill-parties-title" className="text-xl font-semibold text-slate-900">
              Billed to and Shipped to
            </h2>
            <p className="text-base text-slate-600 mt-1">
              Changes bill {bill.billNumber} only. The customer&rsquo;s saved details stay the same.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="p-2 text-slate-500 hover:text-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          <fieldset className="space-y-3">
            <legend className="text-base font-semibold text-slate-900 mb-1">Billed to</legend>
            <div>
              <label htmlFor="bt-name" className={labelCls}>Name</label>
              <input id="bt-name" type="text" value={name} onChange={(e) => setName(e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label htmlFor="bt-phone" className={labelCls}>Phone (optional)</label>
              <input id="bt-phone" type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" className={fieldCls} />
            </div>
            <div>
              <label htmlFor="bt-address" className={labelCls}>Address (optional)</label>
              <textarea id="bt-address" rows={3} value={address} onChange={(e) => setAddress(e.target.value)} className={areaCls} />
            </div>
            <div>
              <label htmlFor="bt-gstin" className={labelCls}>GST no. (optional)</label>
              <input id="bt-gstin" type="text" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} className={`${fieldCls} font-mono uppercase`} />
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-base font-semibold text-slate-900 mb-1">Shipped to</legend>
            <label className="flex items-center gap-2 text-base text-slate-800 cursor-pointer">
              <input type="checkbox" className="w-5 h-5 accent-blue-700" checked={sameAsBillTo} onChange={(e) => setSameAsBillTo(e.target.checked)} />
              Same as Billed to
            </label>
            {!sameAsBillTo && (
              <>
                <div>
                  <label htmlFor="st-name" className={labelCls}>Name</label>
                  <input id="st-name" type="text" value={shipName} onChange={(e) => setShipName(e.target.value)} placeholder="e.g. VIT University, Main Auditorium" className={fieldCls} />
                </div>
                <div>
                  <label htmlFor="st-address" className={labelCls}>Address</label>
                  <textarea id="st-address" rows={3} value={shipAddress} onChange={(e) => setShipAddress(e.target.value)} className={areaCls} />
                </div>
              </>
            )}
          </fieldset>
        </div>

        {error && (
          <div className="mx-6 mb-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base" role="alert">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100">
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
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}
