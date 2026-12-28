// Small pieces shared by the Make bill screen: plain status words, dates and button styles.

import type { Bill, BillItem, DocumentLine } from "@/lib/types";

// Same words as the rest of the app (see the bill list filters).
const STATUS_LABEL: Record<string, string> = {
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

function statusTone(status: string): string {
  if (status === "CANCELLED") return "pill-red";
  if (["CLOSED", "SETTLED", "PAID"].includes(status)) return "pill-green";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED"].includes(status)) return "pill-orange";
  if (["RETURN_INSPECTION", "PENDING_SETTLEMENT"].includes(status)) return "pill-orange";
  if (["ISSUED", "ACTIVE"].includes(status)) return "pill-blue";
  return "pill-gray";
}

export function statusLabel(status?: string | null): string {
  const s = String(status || "");
  return STATUS_LABEL[s] || (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "—");
}

export function StatusBadge({ status }: { status?: string | null }) {
  return (
    <span
      className={`pill ${statusTone(
        String(status || "")
      )}`}
    >
      {statusLabel(status)}
    </span>
  );
}

/** What this screen should show for a bill. */
export type Stage = "cancelled" | "not-sent" | "returns" | "final";

export function stageOf(bill: Bill): Stage {
  const status = String(bill.status);
  const notStarted = ["DRAFT", "ISSUED", "ACTIVE"].includes(status);
  if (status === "CANCELLED") return "cancelled";
  if (["OUT_ON_RENT", "PARTIALLY_RETURNED"].includes(status)) return "returns";
  if (notStarted) return (bill.totalDispatched || 0) > 0 ? "returns" : "not-sent";
  return "final";
}

/** "2026-12-09" -> "9 Dec 2026" (no time-zone shift). */
/** A moment with its time, in India: "28 Dec 2026, 1:05 pm" */
export function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

export function formatDate(value?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || "");
  if (!m) return value || "—";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** "07:30" -> "7:30 AM" */
export function formatTime12(value?: string | null): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || ""));
  if (!m) return String(value || "");
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`;
}

/** Today's date in India (the shop's time zone, whatever the computer's clock is set to), as YYYY-MM-DD. */
export function todayISO(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** The India date a timestamp falls on, as YYYY-MM-DD ("" when there is none). */
export function indiaDateOf(value?: string | null): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t)) : "";
}

/** The fields this screen needs from a bill line (both bill items and document lines have them). */
export type BillLine = Pick<BillItem, "id"> &
  Partial<Pick<DocumentLine, "entryType" | "productId" | "itemName" | "sizeSpec" | "quantity" | "days" | "unitPrice" | "amount">>;

/** Product lines of a bill in printed order. Note lines (text only, no quantity) are left out. */
export function productLines(bill: Bill): BillLine[] {
  const fromBranches = (bill.branches || []).flatMap((b) => b.items || []);
  const lines: BillLine[] =
    bill.documentLines && bill.documentLines.length > 0
      ? bill.documentLines
      : fromBranches.length > 0
        ? fromBranches
        : bill.items || [];
  return lines.filter((l) => l.entryType !== "note");
}

export const primaryBtn =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed";

export const secondaryBtn =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-base font-medium transition-colors";

export const card = "bg-white border border-slate-200 rounded-xl p-4 sm:p-5";
