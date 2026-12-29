import { calculateRentalDays, round2 } from "@/lib/calculations/financial";
import { quoteEndDate } from "@/lib/calculations/quoteDates";

// ============================================================================
// EDIT BILL: the rules the "Edit bill" box and the server both use, so the box always shows what will be saved.
// ============================================================================

/** Pieces of one item on the bill's delivery challans. */
export type SentCounts = {
  name: string;
  /** Went out on delivery challans */
  sent: number;
  /** Still with the customer */
  out: number;
  /** Came back OK (already in the godown stock) */
  back: number;
  /** Recorded damaged or missing: these stay on the delivery challan and on the damage list */
  lost: number;
};

type SentItem = {
  productId?: string | null;
  itemName?: string | null;
  quantityDispatched?: number;
  quantityReturned?: number;
  quantityDamaged?: number;
  quantityMissing?: number;
};

const count = (v: unknown) => Math.max(0, Number(v) || 0);

/** Sent / still out / back / damaged or missing pieces of each item, over all delivery challans of the bill. */
export function sentCountsByProduct(gatePasses: { items?: SentItem[] | null }[] | null | undefined): Map<string, SentCounts> {
  const out = new Map<string, SentCounts>();
  for (const gp of gatePasses || []) {
    for (const it of gp.items || []) {
      if (!it.productId) continue;
      const cur = out.get(it.productId) || { name: it.itemName || "this item", sent: 0, out: 0, back: 0, lost: 0 };
      const sent = count(it.quantityDispatched);
      const back = count(it.quantityReturned);
      const lost = count(it.quantityDamaged) + count(it.quantityMissing);
      cur.sent += sent;
      cur.back += back;
      cur.lost += lost;
      cur.out += Math.max(0, sent - back - lost);
      out.set(it.productId, cur);
    }
  }
  return out;
}

/**
 * The bill now has fewer pieces of an item than were sent: which pieces come off the delivery challans.
 * Pieces still out go back to stock first, then pieces that already came back (stock already has them).
 * Damaged and missing pieces never come off.
 */
export function sentPiecesToTakeOff(counts: SentCounts | undefined, onBill: number): { toStock: number; alreadyBack: number; lostStay: number } {
  if (!counts) return { toStock: 0, alreadyBack: 0, lostStay: 0 };
  const excess = Math.max(0, counts.sent - count(onBill));
  const toStock = Math.min(excess, counts.out);
  const alreadyBack = Math.min(excess - toStock, counts.back);
  return { toStock, alreadyBack, lostStay: excess - toStock - alreadyBack };
}

const dateOnly = (v: unknown) => String(v || "").slice(0, 10);

/** A real calendar date written YYYY-MM-DD. */
export function isRealDate(v: string): boolean {
  const ms = Date.parse(`${v}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** "2026-12-28" → "28 Dec 2026" */
export function plainDate(v: string | null | undefined): string {
  const d = dateOnly(v);
  if (!isRealDate(d)) return "no date";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
}

/** The year a bill number belongs to: 1 April to 31 March. */
export function billYearOf(date: string): { label: string; start: string; end: string } {
  const [y, m] = dateOnly(date).split("-").map(Number);
  const from = m >= 4 ? y : y - 1;
  return { label: `${from}-${String((from + 1) % 100).padStart(2, "0")}`, start: `${from}-04-01`, end: `${from + 1}-03-31` };
}

type BillDates = {
  rentalStartDate?: string | null;
  rentalEndDate?: string | null;
  expectedReturnDate?: string | null;
  rentalDuration?: number | null;
  rentalDays?: number | null;
  additionalRentalDays?: number | null;
};

/** The dates and days the bill has now. The to-date includes extra days added with Change bill. */
export function billDatesNow(bill: BillDates): { from: string; to: string; days: number; extraDays: number } {
  return {
    from: dateOnly(bill.rentalStartDate),
    to: dateOnly(bill.expectedReturnDate || bill.rentalEndDate),
    days: Math.max(1, Number(bill.rentalDuration || bill.rentalDays || 1)),
    extraDays: Math.max(0, Number(bill.additionalRentalDays || 0)),
  };
}

/**
 * Bill days after the from-date or to-date is changed. Extra days added with Change bill keep their own line:
 * an earlier to-date takes the extra days off first, everything else changes the bill days.
 */
export function billDatesAfterEdit(bill: BillDates, next: { from?: string; to?: string }) {
  const now = billDatesNow(bill);
  const from = next.from || now.from;
  const to = next.to || now.to;
  if ((from === now.from && to === now.to) || !isRealDate(from) || !isRealDate(to) || to < from) {
    return { ...now, changed: false };
  }
  let extraDays = now.extraDays;
  if (now.to && to < now.to) extraDays = Math.max(0, extraDays - calculateRentalDays(to, now.to));
  extraDays = Math.min(extraDays, calculateRentalDays(from, to));
  return { from, to, days: Math.max(1, calculateRentalDays(from, addDays(to, -extraDays))), extraDays, changed: true };
}

/**
 * Dates of a bill that has one Date and the Days on its item lines, as on a quotation: the last day is the Date
 * plus the longest Days, less one, plus any extra days. While the Date, the longest Days and the extra days stay
 * the same, the bill keeps the dates it has (older bills were made with a To date of their own).
 */
export function billDatesFromDays(
  bill: BillDates,
  next: { from?: string; longestBefore: number; longestNow: number; extraDays?: number }
) {
  const now = billDatesNow(bill);
  const from = next.from || now.from;
  const extraDays = next.extraDays ?? now.extraDays;
  const sameDays = next.longestNow === next.longestBefore || next.longestNow < 1;
  if (!isRealDate(from) || (from === now.from && sameDays && extraDays === now.extraDays)) return { ...now, changed: false };
  const days = next.longestNow >= 1 ? next.longestNow : now.days;
  // Only fewer extra days: the rest of the bill's dates stay as they are
  if (from === now.from && sameDays && isRealDate(now.to)) {
    const to = addDays(now.to, extraDays - now.extraDays);
    return { from, to: to < from ? from : to, days: now.days, extraDays, changed: true };
  }
  return { from, to: addDays(quoteEndDate(from, days), extraDays), days, extraDays, changed: true };
}

/** Extra days rent after an edit: follows the new rent per day and the extra days that are left. */
export function extraDaysRentAfterEdit(p: {
  charge: number;
  extraDaysBefore: number;
  extraDaysAfter: number;
  rentPerDayBefore: number;
  rentPerDayAfter: number;
}): number {
  if (p.extraDaysBefore <= 0) return round2(p.charge);
  if (p.extraDaysAfter <= 0) return 0;
  const kept = (p.charge * p.extraDaysAfter) / p.extraDaysBefore;
  return Math.max(0, round2(kept + (p.rentPerDayAfter - p.rentPerDayBefore) * p.extraDaysAfter));
}

/** Thrown when an edit would take pieces off the bill that are still with the customer and nobody has said yes to that. */
export class SentItemsError extends Error {
  code = "SENT_ITEMS" as const;
  sentItems: { productId: string; name: string; sent: number; toStock: number }[];
  constructor(items: { productId: string; name: string; sent: number; toStock: number }[]) {
    super(
      `${items.map((i) => `${i.toStock} ${i.name}`).join(", ")} already went out on this bill. ` +
        `To take them off the bill, press "Yes, put them back in stock".`
    );
    this.sentItems = items;
  }
}

/** One line of the bill as the "Edit bill" box sends it. A field that is left out stays as it is. */
export type ChangeBillLine = {
  /** The line's id. A new line brings its own new id, so the same save sent twice adds it once. */
  id?: string;
  entryType?: "product" | "note";
  /** Text of a note line */
  text?: string;
  /** Another item than the line has now swaps the item */
  productId?: string;
  sizeSpec?: string | null;
  deliveryLocation?: string | null;
  notes?: string | null;
  quantity?: unknown;
  unitPrice?: unknown;
  days?: unknown;
};

/** Billed to (customer...) and Shipped to (shipTo..., empty = same as Billed to) of one bill */
export type BillParties = {
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerGstin?: string;
  shipToName?: string;
  shipToAddress?: string;
};

/** Where and when the goods go: hall or venue, name of the function, delivery date (YYYY-MM-DD) and time (HH:MM) */
export type BillEvent = { place?: string; eventName?: string; deliveryDate?: string; deliveryTime?: string };

/** What "Edit bill" saves: the bill as it should be afterwards. */
export type ChangeBillInput = {
  lines?: ChangeBillLine[];
  /** The list has the note lines too, and its order is the bill's order */
  fullList?: boolean;
  /** fromDate is the bill's Date. toDate comes only from a page opened before there was one Date */
  dates?: { billDate?: string; fromDate?: string; toDate?: string; extraDays?: unknown };
  /** The person said yes: pieces still out that were taken off the bill go back to stock */
  putSentBack?: boolean;
  charges?: any;
  companyId?: string;
  supplyState?: string;
  /** Billed to and Shipped to, saved together with the rest. Left out = they stay as they are */
  parties?: BillParties;
  /** The function: hall, function name and delivery. A field left out stays as it is */
  event?: BillEvent;
  /** Owner or admin: may edit a finished bill and an old imported bill */
  allowFinished?: boolean;
  /** A bill number typed by hand; left out = the number stays. */
  billNumber?: string;
  /** Notes at the bottom of the bill; left out = they stay. */
  footNotes?: string;
  /** Terms and Conditions of this bill; left out = they stay. */
  footTerms?: string;
};
