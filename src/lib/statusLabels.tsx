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

/** Dot colours of the pills: blue = waiting to start, orange = goods out / in progress, green = done, red = stopped. */
export function statusTone(status?: string | null): string {
  const s = String(status || "");
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(s)) return "pill-red";
  if (["CLOSED", "SETTLED", "PAID", "CONVERTED", "ACCEPTED"].includes(s)) return "pill-green";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED"].includes(s)) return "pill-orange";
  if (["RETURN_INSPECTION", "PENDING_SETTLEMENT", "REQUIRES_REVISION"].includes(s)) return "pill-orange";
  if (["ISSUED", "ACTIVE", "SENT"].includes(s)) return "pill-blue";
  return "pill-gray";
}

/** Quotation pills: orange = waiting for the customer, blue = OK'd and ready for a bill, green = bill made. */
export function orderStatusTone(status?: string | null): string {
  const s = String(status || "");
  if (["CANCELLED", "REJECTED", "EXPIRED"].includes(s)) return "pill-red";
  if (s === "CONVERTED") return "pill-green";
  if (s === "ACCEPTED") return "pill-blue";
  return "pill-orange";
}

export function StatusPill({ status, kind = "BILL" }: { status?: string | null; kind?: "BILL" | "ORDER" }) {
  return (
    <span className={`pill ${kind === "ORDER" ? orderStatusTone(status) : statusTone(status)}`}>
      {kind === "ORDER" ? orderStatusLabel(status) : billStatusLabel(status)}
    </span>
  );
}
