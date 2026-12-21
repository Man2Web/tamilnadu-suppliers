// ============================================================================
// TAMILNADU SUPPLIERS - QUOTATION DATES
// A quotation has one Date (the first day of the rental) and the Days on each item line. The rental
// runs from the Date for the longest Days, so its last day is Date + longest Days - 1 (a 1-day rental
// ends the same day). Older quotations were made with a From date and a To date of their own; they keep
// them, and print them, as before.
// Used by the New quotation and quotation pages, the server (saving) and the quotation PDF.
// ============================================================================

interface DayLine {
  entryType?: string | null;
  days?: unknown;
}

/** The longest Days on the item lines (note lines are skipped). 0 when no item line has days. */
export function longestLineDays(lines: ReadonlyArray<DayLine> | null | undefined): number {
  let longest = 0;
  for (const l of lines || []) {
    if (!l || l.entryType === "note") continue;
    const d = Number(l.days);
    if (Number.isFinite(d) && d > longest) longest = d;
  }
  return longest > 0 ? Math.ceil(longest) : 0;
}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, 10));

/** Last day of the rental: the Date plus the Days, less one. Returns the Date itself if it is not a date. */
export function quoteEndDate(startDate: string, days: number): string {
  if (!isDay(startDate)) return startDate;
  const ms = Date.parse(`${startDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return startDate;
  const span = Math.max(1, Math.ceil(Number(days) || 1)) - 1;
  return new Date(ms + span * 86_400_000).toISOString().slice(0, 10);
}

interface QuoteDates {
  rentalStartDate?: string | null;
  rentalEndDate?: string | null;
  rentalDays?: number | null;
}

/**
 * True for a quotation made the new way (one Date, the end worked out from the Days), and for a one-day
 * one. False for an older quotation whose To date goes past Date + Days - 1: it keeps showing its range.
 */
export function followsDateAndDays(q: QuoteDates): boolean {
  const start = String(q.rentalStartDate || "").slice(0, 10);
  const end = String(q.rentalEndDate || "").slice(0, 10);
  if (!start || !end) return true;
  const days = Math.max(1, Number(q.rentalDays) || 1);
  return end <= quoteEndDate(start, days);
}

const dayWord = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/**
 * How the quotation's dates are written on the PDF, the WhatsApp message and the list:
 *   new way:  { label: "Date", text: "2026-12-21 (3 days)" }
 *   older:    { label: "Rental Period", text: "2026-12-21 to 2026-12-24 (3 days)" }
 */
export function quoteDateSummary(q: QuoteDates): { label: "Date" | "Rental Period"; text: string } {
  const start = String(q.rentalStartDate || "").slice(0, 10);
  const end = String(q.rentalEndDate || "").slice(0, 10);
  const days = Math.max(1, Number(q.rentalDays) || 1);
  if (followsDateAndDays(q)) return { label: "Date", text: `${start || "-"} (${dayWord(days)})` };
  return { label: "Rental Period", text: `${start} to ${end} (${dayWord(days)})` };
}
