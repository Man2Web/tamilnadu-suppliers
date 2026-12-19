// ============================================================================
// Plain-English status names, shared by every screen.
// Staff have basic computer skills: say what is happening to the goods/money,
// never the internal status code.
// ============================================================================

// These name what is happening to the GOODS. The money stage (Draft, Sent, Partly paid, Paid, Payment overdue)
// is a separate pill, so no word here repeats a money word.
export const BILL_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Booked",
  ISSUED: "Booked",
  ACTIVE: "Booked",
  OUT_ON_RENT: "Goods out",
  PARTIALLY_RETURNED: "Part returned",
  RETURN_INSPECTION: "Damage check",
  PENDING_SETTLEMENT: "Goods back",
  CLOSED: "Finished",
  SETTLED: "Finished",
  PAID: "Finished",
  CANCELLED: "Cancelled",
};

/** Quotation (order) stages: waiting for the customer's OK, OK'd, bill made. Only an OK'd quotation becomes a bill. */
export const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Waiting for OK",
  ISSUED: "Waiting for OK",
  SENT: "Sent – waiting for OK",
  ACCEPTED: "Customer OK'd",
  REQUIRES_REVISION: "Waiting for OK",
  REJECTED: "Customer said no",
  EXPIRED: "Expired",
  CONVERTED: "Bill made",
  CANCELLED: "Cancelled",
};

/** Quotations the customer has not OK'd or refused yet. */
export const isWaitingForOk = (status?: string | null) =>
  ["DRAFT", "ISSUED", "SENT", "REQUIRES_REVISION"].includes(String(status || "").toUpperCase());

const fallback = (s: string) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "—");

export function billStatusLabel(status?: string | null): string {
  return BILL_STATUS_LABEL[String(status || "")] || fallback(String(status || ""));
}

export function orderStatusLabel(status?: string | null): string {
  return ORDER_STATUS_LABEL[String(status || "")] || fallback(String(status || ""));
}

/** Pill colours: blue = waiting to start, amber = goods out / in progress, green = done, red = stopped. */
export function statusTone(status?: string | null): string {
  const s = String(status || "");
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(s)) return "bg-rose-50 text-rose-700 border-rose-200";
  if (["CLOSED", "SETTLED", "PAID", "CONVERTED", "ACCEPTED"].includes(s)) return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED"].includes(s)) return "bg-amber-50 text-amber-800 border-amber-200";
  if (["RETURN_INSPECTION", "PENDING_SETTLEMENT", "REQUIRES_REVISION"].includes(s)) return "bg-orange-50 text-orange-800 border-orange-200";
  if (["ISSUED", "ACTIVE", "SENT"].includes(s)) return "bg-blue-50 text-blue-800 border-blue-200";
  return "bg-slate-100 text-slate-700 border-slate-200";
}

/** Quotation pills: amber = waiting for the customer, blue = OK'd and ready for a bill, green = bill made. */
export function orderStatusTone(status?: string | null): string {
  const s = String(status || "");
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(s)) return "bg-rose-50 text-rose-700 border-rose-200";
  if (s === "CONVERTED") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (s === "ACCEPTED") return "bg-blue-50 text-blue-800 border-blue-200";
  return "bg-amber-50 text-amber-800 border-amber-200";
}

export function StatusPill({ status, kind = "BILL" }: { status?: string | null; kind?: "BILL" | "ORDER" }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full border text-xs font-medium ${kind === "ORDER" ? orderStatusTone(status) : statusTone(status)}`}>
      {kind === "ORDER" ? orderStatusLabel(status) : billStatusLabel(status)}
    </span>
  );
}
