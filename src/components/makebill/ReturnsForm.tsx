"use client";

import React, { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { Bill, GatePass } from "@/lib/types";
import NumberInput from "@/components/ui/NumberInput";
import { useAuth } from "@/lib/auth/AuthContext";
import { card, formatDate, indiaDateOf, primaryBtn, productLines, todayISO } from "./shared";
import { formatINR } from "@/lib/calculations/financial";

/**
 * One dispatched line that still has goods out. Built from the bill's gate pass (dispatch) lines,
 * because that is what the server checks a return against.
 */
export type OutRow = {
  gatePassItemId: string;
  gatePassId: string;
  productId: string;
  itemName: string;
  sizeSpec?: string | null;
  sent: number;
  stillOut: number;
  /** India date these goods went out (YYYY-MM-DD): goods cannot come back before it */
  sentOn: string;
};

/**
 * Lines of this bill that still have goods out, in the same order as the bill.
 * `sentLines` counts every dispatched line, so "nothing out" can be told apart from "no dispatch record".
 */
export function buildOutRows(bill: Bill, gatePasses: GatePass[]): { rows: OutRow[]; sentLines: number } {
  const order = productLines(bill).map((l) => l.productId);
  const rank = (productId: string) => {
    const i = order.indexOf(productId);
    return i === -1 ? order.length : i;
  };
  const sent = gatePasses
    .filter((gp) => gp.billId === bill.id)
    .flatMap((gp) =>
      (gp.items || []).map((it) => {
        const qty = Number(it.quantityDispatched || 0);
        const accounted = Number(it.quantityReturned || 0) + Number(it.quantityDamaged || 0) + Number(it.quantityMissing || 0);
        return {
          gatePassItemId: it.id,
          gatePassId: it.gatePassId || gp.id,
          productId: it.productId,
          itemName: it.itemName,
          sizeSpec: it.sizeSpec,
          sent: qty,
          stillOut: Math.max(0, qty - accounted),
          sentOn: indiaDateOf(gp.dispatchDate || gp.createdAt),
        };
      })
    )
    .filter((r) => r.sent > 0);
  const rows = sent.filter((r) => r.stillOut > 0).sort((a, b) => rank(a.productId) - rank(b.productId));
  return { rows, sentLines: sent.length };
}

// damageCharge / missingCharge: the total charge for those pieces, typed by staff ("" = not typed yet, "0" = no charge)
type Entry = { ok: string; damaged: string; missing: string; okTouched: boolean; damageCharge: string; missingCharge: string };

const toMoney = (v: string) => {
  const n = Math.round(Number(v || 0) * 100) / 100;
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const toCount = (v: string) => {
  const n = Math.floor(Number(v || 0));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Pieces are whole: "1.5" or "-1" is a typing mistake, not 1 */
const isWholeCount = (v: string) => {
  const s = String(v ?? "").trim();
  if (s === "") return true;
  const n = Number(s);
  return Number.isFinite(n) && Number.isInteger(n) && n >= 0;
};

const qtyInput =
  "w-24 h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-right tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-500";

/** Returns table: how many of each item came back OK, damaged or missing. Saves through the bill's returns API. */
export default function ReturnsForm({
  bill,
  rows,
  canSave,
  onSaved,
}: {
  bill: Bill;
  rows: OutRow[];
  canSave: boolean;
  onSaved: () => Promise<void> | void;
}) {
  const { fetchWithAuth } = useAuth();
  const [entries, setEntries] = useState<Record<string, Entry>>(() =>
    Object.fromEntries(
      rows.map((r) => [r.gatePassItemId, { ok: String(r.stillOut), damaged: "0", missing: "0", okTouched: false, damageCharge: "", missingCharge: "" }])
    )
  );
  const [returnDate, setReturnDate] = useState(todayISO);
  const [saving, setSaving] = useState(false);
  // Set once anything is saved: the numbers on screen are then out of date, so the form locks until it reloads.
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = canSave && !saving && !locked;

  const counts = rows.map((r) => {
    const e = entries[r.gatePassItemId];
    const ok = toCount(e?.ok);
    const damaged = toCount(e?.damaged);
    const missing = toCount(e?.missing);
    const damageCharge = damaged > 0 ? toMoney(e?.damageCharge) : 0;
    const missingCharge = missing > 0 ? toMoney(e?.missingCharge) : 0;
    return { row: r, ok, damaged, missing, total: ok + damaged + missing, damageCharge, missingCharge };
  });
  const totals = counts.reduce(
    (t, c) => ({
      ok: t.ok + c.ok,
      damaged: t.damaged + c.damaged,
      missing: t.missing + c.missing,
      stayOut: t.stayOut + Math.max(0, c.row.stillOut - c.total),
      charges: t.charges + c.damageCharge + c.missingCharge,
    }),
    { ok: 0, damaged: 0, missing: 0, stayOut: 0, charges: 0 }
  );
  const tooMany = counts.filter((c) => c.total > c.row.stillOut);
  const nothingEntered = totals.ok + totals.damaged + totals.missing === 0;
  const notWhole = rows.find((r) => {
    const e = entries[r.gatePassItemId];
    return e && !(isWholeCount(e.ok) && isWholeCount(e.damaged) && isWholeCount(e.missing));
  });
  // Goods cannot come back before they went out, nor after today
  const today = todayISO();
  const earliest = rows.map((r) => r.sentOn).filter(Boolean).sort()[0] || "";

  const update = (row: OutRow, field: "ok" | "damaged" | "missing" | "damageCharge" | "missingCharge", value: string) => {
    setError(null);
    setEntries((prev) => {
      const cur = prev[row.gatePassItemId] ?? { ok: "0", damaged: "0", missing: "0", okTouched: false, damageCharge: "", missingCharge: "" };
      const next: Entry = { ...cur, [field]: value };
      if (field === "damageCharge" || field === "missingCharge") {
        // money only: counts stay as they are
      } else if (field === "ok") {
        next.okTouched = true;
      } else if (!cur.okTouched) {
        // Until "Came back OK" is typed by hand, it is the rest of what is out.
        next.ok = String(Math.max(0, row.stillOut - toCount(next.damaged) - toCount(next.missing)));
      }
      return { ...prev, [row.gatePassItemId]: next };
    });
  };

  const save = async () => {
    if (!editable) return;
    setError(null);
    if (notWhole) {
      setError(`"${notWhole.itemName}": type whole numbers of pieces (0, 1, 2 …).`);
      return;
    }
    if (nothingEntered) {
      setError("Enter how many came back before saving.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate || "")) {
      setError("Choose the date the goods came back.");
      return;
    }
    if (returnDate > today) {
      setError("The date goods came back cannot be after today.");
      return;
    }
    const tooEarly = counts.find((c) => c.total > 0 && c.row.sentOn && returnDate < c.row.sentOn);
    if (tooEarly) {
      setError(`"${tooEarly.row.itemName}" went out on ${formatDate(tooEarly.row.sentOn)}. The date goods came back cannot be before that.`);
      return;
    }
    if (tooMany.length > 0) {
      setError(`"${tooMany[0].row.itemName}": more entered than what is out. Please correct it.`);
      return;
    }
    // Every damaged or missing piece needs a charge typed in (0 means no charge), so the bill total is right
    const noCharge = counts.find(
      (c) =>
        (c.damaged > 0 && !String(entries[c.row.gatePassItemId]?.damageCharge ?? "").trim()) ||
        (c.missing > 0 && !String(entries[c.row.gatePassItemId]?.missingCharge ?? "").trim())
    );
    if (noCharge) {
      const which = noCharge.damaged > 0 && !String(entries[noCharge.row.gatePassItemId]?.damageCharge ?? "").trim() ? "damaged" : "missing";
      setError(`"${noCharge.row.itemName}": type the charge for the ${which} pieces. Type 0 if the customer will not be charged.`);
      return;
    }

    // Same item shape the bill page sends. One save per dispatch (gate pass), as the server expects.
    const groups = new Map<string, object[]>();
    for (const c of counts) {
      if (c.total === 0) continue;
      const list = groups.get(c.row.gatePassId) || [];
      list.push({
        gatePassItemId: c.row.gatePassItemId,
        productId: c.row.productId,
        itemName: c.row.itemName,
        goodQuantity: c.ok,
        damagedQuantity: c.damaged,
        missingQuantity: c.missing,
        // The charge typed here goes straight onto the bill (0 = no charge), so the total includes it at once
        damageChargeAmount: c.damageCharge,
        damageChargeDecision: c.damaged > 0 ? (c.damageCharge > 0 ? "ADD_CHARGE" : "NO_CHARGE") : undefined,
        missingChargeAmount: c.missingCharge,
        missingChargeDecision: c.missing > 0 ? (c.missingCharge > 0 ? "ADD_CHARGE" : "NO_CHARGE") : undefined,
        damageNotes: "",
        missingNotes: "",
      });
      groups.set(c.row.gatePassId, list);
    }

    setSaving(true);
    let savedSome = false;
    try {
      for (const items of groups.values()) {
        const res = await fetchWithAuth(`/api/bills/${bill.id}/returns`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ returnDate, items }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403) throw new Error("You do not have permission to record returned goods.");
        if (!res.ok) throw new Error(data.error || `Could not save (error ${res.status}).`);
        savedSome = true;
        setLocked(true);
      }
      await onSaved();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not save.";
      if (savedSome) {
        setError(`Part of the return was saved, but not all of it. ${msg} Open the bill again to see what is still out.`);
      } else {
        setError(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={card} aria-labelledby="returns-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="returns-title" className="text-lg font-semibold text-slate-900">
            Goods coming back
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Count what came back. If some are damaged or missing, type how many and the charge for them.
          </p>
        </div>
        <label className="flex flex-col gap-1 text-sm text-slate-600">
          Date goods came back
          <input
            type="date"
            value={returnDate}
            min={earliest || undefined}
            max={today}
            onChange={(e) => setReturnDate(e.target.value)}
            disabled={!editable}
            className="h-11 px-3 rounded-lg border border-slate-300 bg-white text-base text-slate-900 tabular-nums focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50"
          />
        </label>
      </div>

      <div className="mt-4 overflow-x-auto border border-slate-200 rounded-lg">
        <table className="cards w-full text-left text-base">
          <thead>
            <tr className="bg-slate-50 text-sm text-slate-600 border-b border-slate-200">
              <th className="py-3 px-4 font-medium">Item</th>
              <th className="py-3 px-3 font-medium text-right">Sent</th>
              <th className="py-3 px-3 font-medium text-right">Still out</th>
              <th className="py-3 px-3 font-medium text-right">Came back OK</th>
              <th className="py-3 px-3 font-medium text-right">Damaged</th>
              <th className="py-3 px-4 font-medium text-right">Missing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {counts.map(({ row, total }) => {
              const e = entries[row.gatePassItemId];
              const off = total !== row.stillOut;
              const over = total > row.stillOut;
              const label = row.sizeSpec ? `${row.itemName} (${row.sizeSpec})` : row.itemName;
              return (
                <tr key={row.gatePassItemId} className={off ? "bg-amber-50" : undefined}>
                  <td className="card-title py-2.5 px-4 align-middle">
                    <div className="text-slate-900 font-medium">{label}</div>
                    {off && (
                      <div className={`text-sm mt-0.5 ${over ? "text-rose-700" : "text-amber-800"}`}>
                        {over
                          ? `Only ${row.stillOut} are out. Total entered is ${total}.`
                          : `${row.stillOut - total} will stay out.`}
                      </div>
                    )}
                  </td>
                  <td data-label="Sent" className="py-2.5 px-3 text-right tabular-nums text-slate-700">{row.sent}</td>
                  <td data-label="Still out" className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-900">{row.stillOut}</td>
                  <td data-label="Came back OK" className="py-2.5 px-3 text-right">
                    <NumberInput
                      value={e?.ok ?? ""}
                      onChange={(ev) => update(row, "ok", ev.target.value)}
                      disabled={!editable}
                      aria-label={`${label}: came back OK`}
                      className={qtyInput}
                    />
                  </td>
                  <td data-label="Damaged" className="py-2.5 px-3 text-right align-top">
                    <NumberInput
                      value={e?.damaged ?? ""}
                      onChange={(ev) => update(row, "damaged", ev.target.value)}
                      disabled={!editable}
                      aria-label={`${label}: damaged`}
                      className={qtyInput}
                    />
                    {toCount(e?.damaged) > 0 && (
                      <label className="mt-2 flex flex-col items-end gap-1 text-sm text-rose-800">
                        Charge for them (₹)
                        <NumberInput
                          step="0.01"
                          min="0"
                          value={e?.damageCharge ?? ""}
                          placeholder="0"
                          onChange={(ev) => update(row, "damageCharge", ev.target.value)}
                          disabled={!editable}
                          aria-label={`${label}: charge for damaged pieces`}
                          className={`${qtyInput} w-28 border-rose-300`}
                        />
                      </label>
                    )}
                  </td>
                  <td data-label="Missing" className="py-2.5 px-4 text-right align-top">
                    <NumberInput
                      value={e?.missing ?? ""}
                      onChange={(ev) => update(row, "missing", ev.target.value)}
                      disabled={!editable}
                      aria-label={`${label}: missing`}
                      className={qtyInput}
                    />
                    {toCount(e?.missing) > 0 && (
                      <label className="mt-2 flex flex-col items-end gap-1 text-sm text-rose-800">
                        Charge for them (₹)
                        <NumberInput
                          step="0.01"
                          min="0"
                          value={e?.missingCharge ?? ""}
                          placeholder="0"
                          onChange={(ev) => update(row, "missingCharge", ev.target.value)}
                          disabled={!editable}
                          aria-label={`${label}: charge for missing pieces`}
                          className={`${qtyInput} w-28 border-rose-300`}
                        />
                      </label>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {error && (
        <div role="alert" className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800 flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      )}

      {canSave ? (
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-sm text-slate-700" aria-live="polite">
            {nothingEntered ? (
              "Nothing entered yet."
            ) : (
              <>
                Will save: <span className="tabular-nums font-medium">{totals.ok}</span> came back OK
                {totals.damaged > 0 && (
                  <>
                    , <span className="tabular-nums font-medium">{totals.damaged}</span> damaged
                  </>
                )}
                {totals.missing > 0 && (
                  <>
                    , <span className="tabular-nums font-medium">{totals.missing}</span> missing
                  </>
                )}
                .
                {totals.charges > 0 && (
                  <>
                    {" "}
                    <span className="font-medium">{formatINR(totals.charges)}</span> damage / missing charge will be added to the bill.
                  </>
                )}
                {totals.stayOut > 0 && (
                  <>
                    {" "}
                    <span className="tabular-nums font-medium">{totals.stayOut}</span> will stay out.
                  </>
                )}
              </>
            )}
          </p>
          <button
            type="button"
            onClick={save}
            disabled={!editable || nothingEntered || tooMany.length > 0 || Boolean(notWhole)}
            className={primaryBtn}
          >
            {saving && <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />}
            {saving ? "Saving…" : locked ? "Saved" : "Save returned goods"}
          </button>
        </div>
      ) : (
        <p className="mt-4 text-sm text-slate-600">
          You can see what is still out, but you do not have permission to record returned goods.
        </p>
      )}
    </section>
  );
}
