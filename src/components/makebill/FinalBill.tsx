"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, CreditCard, Download, Loader2, Printer } from "lucide-react";
import type { Bill, DamageMissingIncident } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { otherChargeLines } from "@/lib/extraCharges";
import { useAuth } from "@/lib/auth/AuthContext";
import { card, primaryBtn, productLines, secondaryBtn } from "./shared";

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

function chargeText(inc: DamageMissingIncident): { text: string; cls: string } {
  if (inc.chargeApprovalStatus === "ADD_CHARGE") return { text: formatINR(n(inc.finalApprovedCharge)), cls: "text-slate-900" };
  if (inc.chargeApprovalStatus === "NO_CHARGE") return { text: "No charge", cls: "text-slate-600" };
  return { text: "Not decided yet", cls: "text-amber-800 font-medium" };
}

/**
 * The final bill: items, charges, total, paid and balance, with print and payment buttons.
 * Money is taken on the bill page (Payments); "Finish bill" shows here once nothing is left to do.
 */
export default function FinalBill({
  bill,
  canPrint,
  canTakePayment,
  canFinish = false,
  onFinished,
}: {
  bill: Bill;
  canPrint: boolean;
  canTakePayment: boolean;
  canFinish?: boolean;
  onFinished?: () => Promise<void> | void;
}) {
  const { fetchWithAuth } = useAuth();
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const lines = productLines(bill);
  const incidents = (bill.incidents || []).filter((i) => n(i.quantityAffected) > 0);
  const hasPending = bill.status === "RETURN_INSPECTION" || incidents.some((i) => i.chargeApprovalStatus === "PENDING_DECISION");

  const total = n(bill.grandTotal);
  const paid = n(bill.amountPaid) + n(bill.advancePaid) + n(bill.depositAdjustment);
  const balance = n(bill.balanceDue);
  const credit = n(bill.customerCredit);
  const depositHeld = n(bill.securityDepositHeld);
  const finished = ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
  const goodsOut = n(bill.totalDispatched) - n(bill.totalReturnedGood) - n(bill.totalDamaged) - n(bill.totalMissing) > 0;
  // Finish only when everything is done: goods back, charges decided, nothing to pay, no deposit held
  const readyToFinish = !finished && !goodsOut && !hasPending && balance <= 0.005 && depositHeld <= 0.005 && n(bill.totalDispatched) > 0;

  const finish = async () => {
    setFinishError(null);
    setFinishing(true);
    try {
      const res = await fetchWithAuth(`/api/bills/${bill.id}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not finish the bill. Please try again.");
      await onFinished?.();
    } catch (e) {
      setFinishError(e instanceof Error ? e.message : "Could not finish the bill.");
    } finally {
      setFinishing(false);
    }
  };

  // Rows between the items and the total; only the ones with an amount are shown.
  const charges: { label: string; amount: number }[] = [
    { label: "Items", amount: n(bill.subtotal) },
    { label: "Transport", amount: n(bill.transportCharges) },
    { label: "Loading", amount: n(bill.loadingCharges) },
    { label: "Labour", amount: n(bill.laborCharges) },
    // Charges named by staff (e.g. "Generator rent"), each on its own line
    ...otherChargeLines(bill),
    { label: "Discount", amount: -n(bill.discountAmount) },
    { label: "GST", amount: n(bill.totalTax) },
    { label: "Extra days rent", amount: n(bill.additionalRentalCharges) },
    { label: "Late fee", amount: n(bill.lateFeeCharges) },
    { label: "Damage charges", amount: n(bill.approvedDamageCharges) },
    { label: "Missing items charges", amount: n(bill.approvedMissingCharges) },
  ].filter((c, i) => i === 0 || Math.abs(c.amount) >= 0.01);
  const roundOff = Math.round((total - charges.reduce((s, c) => s + c.amount, 0)) * 100) / 100;
  if (Math.abs(roundOff) >= 0.01 && Math.abs(roundOff) < 1) charges.push({ label: "Round off", amount: roundOff });

  const showPayment = canTakePayment && balance > 0;
  const showDepositBack = canTakePayment && depositHeld > 0 && !finished;
  const showFinish = canFinish && readyToFinish;
  const paymentIsMain = showPayment && !hasPending;
  const depositIsMain = !paymentIsMain && showDepositBack && !hasPending;
  const printIsMain = !hasPending && !paymentIsMain && !depositIsMain && !showFinish;

  return (
    <section className={card} aria-labelledby="final-bill-title">
      <h2 id="final-bill-title" className="text-lg font-semibold text-slate-900">
        Final bill
      </h2>
      <p className="text-sm text-slate-600 mt-0.5">
        {finished
          ? "This bill is finished."
          : readyToFinish
          ? "All goods are back and everything is paid. Press Finish bill."
          : "All goods are back. Check the amounts, print the bill and take payment."}
      </p>

      {hasPending && (
        <div className="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-lg flex flex-col sm:flex-row sm:items-center gap-3">
          <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" strokeWidth={1.75} />
          <p className="flex-1 text-base text-amber-900">
            Charges for damaged or missing items are not decided yet. Decide them on the bill page first. The total below
            may change.
          </p>
          <Link href={`/bills/${bill.id}#damage`} className={primaryBtn}>
            Decide charges
          </Link>
        </div>
      )}

      {/* Items */}
      <div className="mt-4 overflow-x-auto border border-slate-200 rounded-lg">
        <table className="cards w-full text-left text-base">
          <thead>
            <tr className="bg-slate-50 text-sm text-slate-600 border-b border-slate-200">
              <th className="py-3 px-4 font-medium">Item</th>
              <th className="py-3 px-3 font-medium text-right">Qty</th>
              <th className="py-3 px-3 font-medium text-right">Days</th>
              <th className="py-3 px-3 font-medium text-right">Rate</th>
              <th className="py-3 px-4 font-medium text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.length === 0 && (
              <tr>
                <td colSpan={5} className="py-6 text-center text-slate-500">
                  No items on this bill.
                </td>
              </tr>
            )}
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="card-title py-2.5 px-4 text-slate-900">
                  {l.itemName}
                  {l.sizeSpec ? <span className="text-slate-500"> ({l.sizeSpec})</span> : null}
                </td>
                <td data-label="Qty" className="py-2.5 px-3 text-right tabular-nums">{n(l.quantity)}</td>
                <td data-label="Days" className="py-2.5 px-3 text-right tabular-nums">{l.days ?? "—"}</td>
                <td data-label="Rate" className="py-2.5 px-3 text-right tabular-nums">{formatINR(n(l.unitPrice))}</td>
                <td data-label="Amount" className="card-side py-2.5 px-4 text-right tabular-nums">{formatINR(n(l.amount))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Damaged or missing */}
      {incidents.length > 0 && (
        <div className="mt-4">
          <h3 className="text-base font-medium text-slate-900">Damaged or missing</h3>
          <div className="mt-2 overflow-x-auto border border-slate-200 rounded-lg">
            <table className="cards w-full text-left text-base">
              <thead>
                <tr className="bg-slate-50 text-sm text-slate-600 border-b border-slate-200">
                  <th className="py-2.5 px-4 font-medium">Item</th>
                  <th className="py-2.5 px-3 font-medium">What happened</th>
                  <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-4 font-medium text-right">Charge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {incidents.map((inc) => {
                  const c = chargeText(inc);
                  return (
                    <tr key={inc.id}>
                      <td className="card-title py-2.5 px-4 text-slate-900">{inc.productName}</td>
                      <td data-label="What happened" className="py-2.5 px-3 text-slate-700">{inc.type === "MISSING" ? "Missing" : "Damaged"}</td>
                      <td data-label="Qty" className="py-2.5 px-3 text-right tabular-nums">{n(inc.quantityAffected)}</td>
                      <td data-label="Charge" className={`card-side py-2.5 px-4 text-right tabular-nums ${c.cls}`}>{c.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Totals */}
      <div className="mt-5 flex justify-end">
        <dl className="w-full sm:w-96 text-base">
          {charges.map((c) => (
            <div key={c.label} className="flex justify-between gap-4 py-1">
              <dt className="text-slate-600">{c.label}</dt>
              <dd className="tabular-nums text-slate-900">
                {c.amount < 0 ? `− ${formatINR(-c.amount)}` : formatINR(c.amount)}
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 py-2 mt-1 border-t border-slate-200 text-lg font-semibold text-slate-900">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatINR(total)}</dd>
          </div>
          <div className="flex justify-between gap-4 py-1">
            <dt className="text-slate-600">Paid</dt>
            <dd className="tabular-nums text-emerald-700">{formatINR(paid)}</dd>
          </div>
          <div
            className={`flex justify-between items-baseline gap-4 mt-2 p-3 rounded-lg border ${
              balance > 0 ? "bg-rose-50 border-rose-200 text-rose-700" : "bg-emerald-50 border-emerald-200 text-emerald-700"
            }`}
          >
            <dt className="text-base font-medium">Balance to pay</dt>
            <dd className="text-2xl font-semibold tabular-nums">{formatINR(balance)}</dd>
          </div>
          {balance <= 0 && credit <= 0 && <p className="mt-1 text-sm text-emerald-700 text-right">Fully paid.</p>}
          {credit > 0 && (
            <p className="mt-1 text-sm text-slate-700 text-right">
              Customer has paid <span className="tabular-nums font-medium">{formatINR(credit)}</span> more than the total.
            </p>
          )}
          {depositHeld > 0 && (
            <p className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
              Security deposit held: <span className="tabular-nums font-medium">{formatINR(depositHeld)}</span>. Give it back
              to the customer before you finish the bill. It is not part of the bill.
            </p>
          )}
        </dl>
      </div>

      {finishError && (
        <div role="alert" className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800 flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" strokeWidth={1.75} />
          <span>{finishError}</span>
        </div>
      )}

      {/* Actions */}
      <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap justify-end gap-3">
        <Link href={`/bills/${bill.id}`} className={secondaryBtn}>
          Open full bill
        </Link>
        {canPrint && (
          <a
            href={`/api/documents/bill/${bill.id}/pdf`}
            target="_blank"
            rel="noreferrer"
            className={printIsMain ? primaryBtn : secondaryBtn}
          >
            <Printer className="w-5 h-5" strokeWidth={1.75} />
            Print bill
          </a>
        )}
        {canPrint && (
          <a href={`/api/documents/bill/${bill.id}/pdf?download=1`} download className={secondaryBtn}>
            <Download className="w-5 h-5" strokeWidth={1.75} />
            Download bill
          </a>
        )}
        {showPayment && (
          <Link href={`/bills/${bill.id}#payments`} className={paymentIsMain ? primaryBtn : secondaryBtn}>
            <CreditCard className="w-5 h-5" strokeWidth={1.75} />
            Take payment
          </Link>
        )}
        {showDepositBack && (
          <Link href={`/bills/${bill.id}#payments`} className={depositIsMain ? primaryBtn : secondaryBtn}>
            <CreditCard className="w-5 h-5" strokeWidth={1.75} />
            Give deposit back
          </Link>
        )}
        {showFinish && (
          <button type="button" onClick={finish} disabled={finishing} className={primaryBtn}>
            {finishing ? (
              <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
            ) : (
              <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />
            )}
            {finishing ? "Finishing…" : "Finish bill"}
          </button>
        )}
      </div>
    </section>
  );
}
