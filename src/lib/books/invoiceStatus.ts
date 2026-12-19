// ============================================================================
// Invoice (bill) stages, Zoho Books style:
//   Draft -> Sent -> Partly paid -> Paid, Overdue when money is still due after
//   the rental end date, Cancelled when the bill was cancelled.
// The stage is worked out from the bill; nothing extra is stored except when
// the bill was sent. The rental stages (out on rent, returned) stay as they are.
// ============================================================================

import type { Bill } from "@/lib/types";

export type InvoiceStage = "DRAFT" | "SENT" | "PARTLY_PAID" | "OVERDUE" | "PAID" | "CANCELLED";

export const INVOICE_STAGES: Array<{ key: InvoiceStage; label: string; hint: string; badge: string }> = [
  { key: "DRAFT", label: "Draft", hint: "Not given to the customer yet", badge: "bg-slate-100 text-slate-700 border-slate-300" },
  { key: "SENT", label: "Sent", hint: "Given to the customer, no money yet", badge: "bg-blue-50 text-blue-800 border-blue-200" },
  { key: "PARTLY_PAID", label: "Partly paid", hint: "Some money received", badge: "bg-amber-50 text-amber-900 border-amber-200" },
  { key: "OVERDUE", label: "Payment overdue", hint: "Money still due after the rental end date", badge: "bg-rose-50 text-rose-800 border-rose-200" },
  { key: "PAID", label: "Paid", hint: "Fully paid", badge: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  { key: "CANCELLED", label: "Cancelled", hint: "Bill cancelled", badge: "bg-slate-50 text-slate-500 border-slate-200" },
];

export const invoiceStageInfo = (k: InvoiceStage) => INVOICE_STAGES.find((s) => s.key === k)!;

type BillLike = Pick<Bill, "status" | "grandTotal" | "balanceDue" | "amountPaid" | "advancePaid"> &
  Partial<Pick<Bill, "sentAt" | "rentalEndDate" | "expectedReturnDate" | "billDate">>;

const day = (d?: string | null) => String(d || "").slice(0, 10);

/** The date money on the bill is due: the end of the rental (a later to-date from Change bill moves it). */
export const invoiceDueDate = (bill: BillLike) => day(bill.expectedReturnDate || bill.rentalEndDate || bill.billDate) || null;

export function invoiceStage(bill: BillLike, today: string): InvoiceStage {
  if (String(bill.status).toUpperCase() === "CANCELLED") return "CANCELLED";
  const received = Number(bill.amountPaid || 0) + Number(bill.advancePaid || 0);
  const balance = Number(bill.balanceDue || 0);
  const sent = Boolean(bill.sentAt);
  if (balance <= 0.005 && (received > 0 || Number(bill.grandTotal || 0) <= 0)) return "PAID";
  const due = invoiceDueDate(bill);
  if (balance > 0.005 && (sent || received > 0) && due && due < today) return "OVERDUE";
  if (received > 0) return "PARTLY_PAID";
  return sent ? "SENT" : "DRAFT";
}
