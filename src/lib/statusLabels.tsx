// ============================================================================
// Plain-English status names, shared by every screen.
// Staff have basic computer skills: say what is happening to the goods/money,
// never the internal status code.
// ============================================================================

export const BILL_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Booked",
  ACTIVE: "Booked",
  OUT_ON_RENT: "Goods out",
  PARTIALLY_RETURNED: "Part returned",
  RETURN_INSPECTION: "Damage check",
  PENDING_SETTLEMENT: "Waiting for payment",
  CLOSED: "Finished",
  SETTLED: "Finished",
  PAID: "Finished",
  CANCELLED: "Cancelled",
};

export const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Order taken",
  SENT: "Sent to customer",
  ACCEPTED: "Confirmed",
  REQUIRES_REVISION: "Needs change",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
  CONVERTED: "Moved to bill entry",
  CANCELLED: "Cancelled",
};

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

export function StatusPill({ status, kind = "BILL" }: { status?: string | null; kind?: "BILL" | "ORDER" }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-full border text-xs font-medium ${statusTone(status)}`}>
      {kind === "ORDER" ? orderStatusLabel(status) : billStatusLabel(status)}
    </span>
  );
}
