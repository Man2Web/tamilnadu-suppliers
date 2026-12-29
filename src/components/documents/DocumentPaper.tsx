import { footBlocks } from "@/lib/footNotes";
import React from "react";
import { additionsGst, billTaxRatePercent, formatINR, isGstRegistered } from "@/lib/calculations/financial";
import { billDatesNow } from "@/lib/billEdit";
import { otherChargeLines } from "@/lib/extraCharges";
import { formatDate, formatTime12 } from "@/components/makebill/shared";
import type { Bill, Quotation } from "@/lib/types";

// ============================================================================
// The bill or quotation as a paper on the screen: the same parts, in the same order, as the printed one.
// Only to read. Changes are made with Edit.
// ============================================================================

export type PaperLine = {
  id: string;
  entryType?: string;
  text?: string | null;
  itemName?: string;
  sizeSpec?: string | null;
  deliveryLocation?: string | null;
  notes?: string | null;
  quantity?: number;
  unitPrice?: number;
  days?: number;
  amount?: number | null;
};

/** Every line of a saved bill or quotation, notes too (older ones keep them under branches or items). */
export function linesOf(doc: Bill | Quotation): PaperLine[] {
  const lines = (doc.documentLines || []) as PaperLine[];
  if (lines.length > 0) return lines;
  const branches = (doc.branches || []) as { items?: PaperLine[] }[];
  return branches.length > 0 ? branches.flatMap((b) => b.items || []) : ((doc as Quotation).items as PaperLine[]) || [];
}

/** Items under the place they stand in the hall (Stage, Entrance), in the order each place first comes; the rest first. */
function byPlace(lines: PaperLine[], hall: string) {
  const groups: { place: string; lines: PaperLine[] }[] = [{ place: "", lines: [] }];
  let current = groups[0];
  for (const l of lines) {
    if (l.entryType !== "note") {
      const own = String(l.deliveryLocation || "").trim();
      const place = own === hall ? "" : own;
      const found = groups.find((g) => g.place.toLowerCase() === place.toLowerCase());
      current = found || { place, lines: [] };
      if (!found) groups.push(current);
    }
    current.lines.push(l);
  }
  return groups.filter((g) => g.lines.length > 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const pieces = (n: number) => n.toLocaleString("en-IN");

export default function DocumentPaper({ kind, doc }: { kind: "bill" | "quotation"; doc: Bill | Quotation }) {
  const isBill = kind === "bill";
  const bill = doc as Bill;
  const quote = doc as Quotation;
  const company = doc.companySnapshot || {};
  const isGst = isGstRegistered(doc.taxType);
  const hall = String(doc.placeOfSupply || doc.deliveryLocation || "").trim();
  const lines = linesOf(doc);
  const dates = isBill ? billDatesNow(bill) : { from: quote.rentalStartDate, to: quote.rentalEndDate, days: Number(quote.rentalDays) || 1, extraDays: 0 };
  const items = lines.filter((l) => l.entryType !== "note");
  const amountOf = (l: PaperLine) => (l.amount === undefined || l.amount === null ? round2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * Math.max(1, Number(l.days || dates.days) || 1)) : Number(l.amount) || 0);
  const itemsTotal = round2(items.reduce((s, l) => s + amountOf(l), 0));
  const groups = byPlace(lines, hall);

  // The rows between the items and the total, the same ones the printed bill has
  const extraRent = isBill ? round2(Number(bill.additionalRentalCharges) || 0) : 0;
  const lateFee = isBill ? round2(Number(bill.lateFeeCharges) || 0) : 0;
  const rate = billTaxRatePercent(doc as Bill);
  const rows = [
    { label: "To and Fro Transport Charges", amount: Number(doc.transportCharges) || 0 },
    { label: "Loading and Unloading Charges", amount: Number(doc.loadingCharges) || 0 },
    { label: "Labour", amount: Number(doc.laborCharges) || 0 },
    ...otherChargeLines(doc),
    { label: "Discount", amount: -(Number(doc.discountAmount) || 0) },
    { label: `CGST ${Number(doc.cgstRate) || 9}%`, amount: Number(doc.cgstAmount) || 0 },
    { label: `SGST ${Number(doc.sgstRate) || 9}%`, amount: Number(doc.sgstAmount) || 0 },
    { label: `IGST ${Number(doc.igstRate) || 18}%`, amount: Number(doc.igstAmount) || 0 },
    { label: `Extra days rent${dates.extraDays > 0 ? ` (${dates.extraDays} ${dates.extraDays === 1 ? "day" : "days"})` : ""}`, amount: extraRent },
    { label: "Late return fee", amount: lateFee },
    { label: "GST on extra days", amount: additionsGst(extraRent, lateFee, rate) },
    { label: "Damage charges", amount: isBill ? Number(bill.approvedDamageCharges) || 0 : 0 },
    { label: "Missing items", amount: isBill ? Number(bill.approvedMissingCharges) || 0 : 0 },
  ].filter((r) => Math.abs(r.amount) > 0.004);
  const total = Number(doc.grandTotal) || 0;
  const foot = footBlocks(doc, isBill ? "bill" : "quotation");
  // Old bills can carry a rupee rounding, or a total saved before a rule changed: shown, so the rows add up
  const gap = round2(total - itemsTotal - rows.reduce((s, r) => s + r.amount, 0));
  if (Math.abs(gap) > 0.004) rows.push({ label: Math.abs(gap) < 1 ? "Round off" : "Other changes", amount: gap });
  const paid = isBill ? round2((Number(bill.amountPaid) || 0) + (Number(bill.advancePaid) || 0) + (Number(bill.depositAdjustment) || 0)) : 0;

  const facts = [
    { label: isBill ? "Bill date" : "Quotation date", value: formatDate(isBill ? bill.billDate : quote.quotationDate) },
    { label: "Function date", value: formatDate(dates.from) },
    { label: "Rent for", value: `${dates.days + dates.extraDays} ${dates.days + dates.extraDays === 1 ? "day" : "days"}${dates.to && String(dates.to).slice(0, 10) !== String(dates.from).slice(0, 10) ? `, till ${formatDate(dates.to)}` : ""}` },
    { label: "Function", value: doc.eventName },
    { label: "Hall / place", value: hall },
    { label: "Delivery", value: doc.deliveryDate || doc.deliveryTime ? `${doc.deliveryDate ? formatDate(doc.deliveryDate) : ""}${doc.deliveryTime ? ` ${formatTime12(doc.deliveryTime)}` : ""}`.trim() : "" },
    { label: "Valid until", value: !isBill && quote.validUntil ? formatDate(quote.validUntil) : "" },
    { label: "State for GST", value: isGst ? doc.supplyState || "" : "" },
  ].filter((x) => x.value);

  let n = 0;
  const cols = "sm:grid sm:grid-cols-[2rem_minmax(0,1fr)_4.5rem_3.5rem_6.5rem_7.5rem] sm:gap-x-3";

  return (
    <article aria-label={`${isBill ? "Bill" : "Quotation"} ${isBill ? bill.billNumber : quote.quotationNumber}`} className="max-w-[56rem] mx-auto bg-white border border-slate-200 rounded-xl p-4 sm:p-8 text-[15px] text-slate-800">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 pb-4 border-b-2 border-[var(--charcoal)]">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-lg font-bold text-slate-900">{company.displayName || company.name || "Tamilnadu Suppliers"}</p>
          {company.address && <p className="text-sm text-slate-600 whitespace-pre-line">{company.address}</p>}
          <p className="text-sm text-slate-600">{[company.phone && `Phone ${company.phone}`, isGst && company.gstin && `GSTIN ${company.gstin}`].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-xl font-bold text-[var(--tint)]">{isBill ? (isGst ? "Tax invoice" : "Bill") : "Quotation"}</p>
          <p className="font-semibold text-slate-900">{isBill ? bill.billNumber : quote.quotationNumber}</p>
        </div>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-4 py-4">
        <div className="space-y-3 min-w-0">
          <div>
            <p className="text-sm text-slate-500">Billed to</p>
            <p className="font-semibold text-slate-900">{doc.customerName}</p>
            {doc.customerAddress && <p className="whitespace-pre-line">{doc.customerAddress}</p>}
            {doc.customerPhone && <p className="tabular-nums">{doc.customerPhone}</p>}
            {doc.customerGstin && <p>GSTIN {doc.customerGstin}</p>}
          </div>
          {(doc.shipToName || doc.shipToAddress) && (
            <div>
              <p className="text-sm text-slate-500">Shipped to</p>
              {doc.shipToName && <p className="font-semibold text-slate-900">{doc.shipToName}</p>}
              {doc.shipToAddress && <p className="whitespace-pre-line">{doc.shipToAddress}</p>}
            </div>
          )}
        </div>
        <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 content-start">
          {facts.map((x) => (
            <React.Fragment key={x.label}>
              <dt className="text-slate-500">{x.label}</dt>
              <dd className="text-slate-900">{x.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>

      <div className="border-y border-slate-300">
        <div aria-hidden="true" className={`hidden ${cols} py-2 text-sm font-semibold text-slate-600 border-b border-slate-200`}>
          <span>#</span>
          <span>Item</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Days</span>
          <span className="text-right">Rate</span>
          <span className="text-right">Amount</span>
        </div>
        {items.length === 0 && <p className="py-6 text-center text-slate-500">No items yet.</p>}
        {groups.map((g) => (
          <section key={g.place || "-"} aria-label={g.place || "Items"}>
            {g.place && <h3 className="pt-3 pb-1 font-semibold text-slate-900 underline underline-offset-4 decoration-slate-300">{g.place}</h3>}
            <ul className="divide-y divide-slate-100">
              {g.lines.map((l) =>
                l.entryType === "note" ? (
                  <li key={l.id} className="py-2 sm:pl-11 text-slate-600">{l.text || l.itemName}</li>
                ) : (
                  <li key={l.id} className={`py-2 ${cols} max-sm:flex max-sm:flex-wrap max-sm:justify-between max-sm:gap-x-3`}>
                    <span className="hidden sm:block text-slate-500 tabular-nums">{++n}</span>
                    <span className="min-w-0 max-sm:flex-1">
                      <span className="font-medium text-slate-900">{l.itemName}</span>
                      {l.sizeSpec && <span className="text-slate-500"> · {l.sizeSpec}</span>}
                      {l.notes && <span className="block text-sm text-slate-600">{l.notes}</span>}
                      <span className="sm:hidden block text-sm text-slate-600 tabular-nums">
                        {pieces(Number(l.quantity) || 0)} × {formatINR(Number(l.unitPrice) || 0)}
                        {(Number(l.days || dates.days) || 1) > 1 ? ` × ${Number(l.days || dates.days)} days` : ""}
                      </span>
                    </span>
                    <span className="hidden sm:block text-right tabular-nums">{pieces(Number(l.quantity) || 0)}</span>
                    <span className="hidden sm:block text-right tabular-nums">{Number(l.days || dates.days) || 1}</span>
                    <span className="hidden sm:block text-right tabular-nums">{formatINR(Number(l.unitPrice) || 0)}</span>
                    <span className="text-right tabular-nums font-medium text-slate-900">{formatINR(amountOf(l))}</span>
                  </li>
                )
              )}
            </ul>
          </section>
        ))}
      </div>

      <dl className="mt-3 sm:ml-auto sm:w-80 space-y-1.5 tabular-nums">
        <div className="flex justify-between gap-4">
          <dt className="text-slate-600">
            {items.length} {items.length === 1 ? "item" : "items"}, {pieces(items.reduce((s, l) => s + (Number(l.quantity) || 0), 0))} pieces
          </dt>
          <dd>{formatINR(itemsTotal)}</dd>
        </div>
        {rows.map((r, i) => (
          <div key={`${r.label}-${i}`} className="flex justify-between gap-4">
            <dt className="text-slate-600">{r.label}</dt>
            <dd>{r.amount < 0 ? `−${formatINR(-r.amount)}` : formatINR(r.amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 pt-1 text-lg font-bold text-slate-900">
          <dt>Total</dt>
          <dd>{formatINR(total)}</dd>
        </div>
        {isBill && paid > 0 && (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-600">Paid so far</dt>
              <dd>{formatINR(paid)}</dd>
            </div>
            <div className={`flex justify-between gap-4 font-semibold ${Number(bill.balanceDue) > 0.005 ? "text-rose-700" : "text-emerald-700"}`}>
              <dt>{Number(bill.customerCredit) > 0.005 ? "To give back" : "Balance to pay"}</dt>
              <dd>{formatINR(Number(bill.customerCredit) > 0.005 ? Number(bill.customerCredit) : Number(bill.balanceDue) || 0)}</dd>
            </div>
          </>
        )}
        {!isBill && Number(quote.advanceRequired) > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-slate-600">Advance to pay now</dt>
            <dd>{formatINR(Number(quote.advanceRequired))}</dd>
          </div>
        )}
        {!isBill && Number(quote.securityDepositRequired) > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-slate-600">Deposit, given back later</dt>
            <dd>{formatINR(Number(quote.securityDepositRequired))}</dd>
          </div>
        )}
      </dl>
      {foot.length > 0 && (
        <div className="mt-5 pt-3 border-t border-slate-200 space-y-3 text-sm text-slate-700">
          {foot.map((b) => (
            <section key={b.title} aria-label={b.title}>
              <h3 className="font-semibold text-slate-900">{b.title}</h3>
              <p className="whitespace-pre-line [overflow-wrap:anywhere]">{b.lines.join("\n")}</p>
            </section>
          ))}
        </div>
      )}
    </article>
  );
}
