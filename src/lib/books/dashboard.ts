// ============================================================================
// Owner's Home dashboard (Zoho Books style): money billed and received by
// month, money to collect with its age, deposits held, who owes the most.
// Pure function over bills and payments so it can be tested without a server.
// ============================================================================

import type { Bill, Payment } from "@/lib/types";

export type FinancialYearChoice = "current" | "previous";

export interface BooksMonth {
  key: string; // 2026-04
  label: string; // Apr
  billed: number;
  received: number;
  refunded: number;
}

export interface BooksDashboard {
  today: string;
  financialYear: { label: string; start: string; end: string; choice: FinancialYearChoice };
  months: BooksMonth[];
  yearTotals: { billed: number; received: number; refunded: number; billCount: number };
  thisMonth: { label: string; billed: number; received: number; previousLabel: string; previousBilled: number; previousReceived: number };
  receivables: { total: number; billCount: number; buckets: Array<{ label: string; amount: number; count: number }> };
  depositsHeld: { total: number; billCount: number };
  topCustomers: Array<{ key: string; customerId: string | null; name: string; amount: number; bills: number }>;
  recentPayments: Array<{
    id: string;
    date: string;
    customerName: string;
    amount: number;
    type: Payment["paymentType"];
    method: Payment["paymentMethod"];
    billId: string | null;
  }>;
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Today's date in India as YYYY-MM-DD. */
export function todayInIndia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

/** Indian financial year (1 April to 31 March) that holds the given date. */
export function financialYearOf(date: string, choice: FinancialYearChoice = "current") {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  let startYear = m >= 4 ? y : y - 1;
  if (choice === "previous") startYear -= 1;
  return {
    startYear,
    start: `${startYear}-04-01`,
    end: `${startYear + 1}-03-31`,
    label: `FY ${startYear}–${String(startYear + 1).slice(2)}`,
  };
}

const monthKey = (date?: string | null) => (date ? String(date).slice(0, 7) : "");

function shiftMonth(key: string, by: number): string {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7)) - 1 + by;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}

const monthLabel = (key: string) => MONTH_LABELS[Number(key.slice(5, 7)) - 1] || key;
const fullMonthLabel = (key: string) => `${monthLabel(key)} ${key.slice(0, 4)}`;

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/** A bill that counts as a sale: anything raised and not cancelled. */
const isLiveBill = (b: Bill) => b.status !== "CANCELLED" && b.status !== "DRAFT";
const moneyIn = (p: Payment) => !p.isReversed && p.paymentType !== "DEPOSIT_REFUND";
const moneyOut = (p: Payment) => !p.isReversed && p.paymentType === "DEPOSIT_REFUND";

export function buildBooksDashboard(
  bills: Bill[],
  payments: Payment[],
  options: { today?: string; financialYear?: FinancialYearChoice } = {}
): BooksDashboard {
  const today = options.today || todayInIndia();
  const choice: FinancialYearChoice = options.financialYear === "previous" ? "previous" : "current";
  const fy = financialYearOf(today, choice);
  const liveBills = bills.filter(isLiveBill);

  // Months of the financial year; the current year stops at this month.
  const firstKey = `${fy.startYear}-04`;
  const lastKey = choice === "current" ? monthKey(today) : `${fy.startYear + 1}-03`;
  const months: BooksMonth[] = [];
  for (let k = firstKey; k <= lastKey && months.length < 12; k = shiftMonth(k, 1)) {
    months.push({ key: k, label: monthLabel(k), billed: 0, received: 0, refunded: 0 });
  }
  const byKey = new Map(months.map((m) => [m.key, m]));

  let billCount = 0;
  for (const b of liveBills) {
    const m = byKey.get(monthKey(b.billDate));
    if (!m) continue;
    m.billed += num(b.grandTotal);
    billCount += 1;
  }
  for (const p of payments) {
    const m = byKey.get(monthKey(p.paymentDate));
    if (!m) continue;
    if (moneyIn(p)) m.received += num(p.amount);
    else if (moneyOut(p)) m.refunded += num(p.amount);
  }
  for (const m of months) {
    m.billed = round2(m.billed);
    m.received = round2(m.received);
    m.refunded = round2(m.refunded);
  }

  const yearTotals = {
    billed: round2(months.reduce((s, m) => s + m.billed, 0)),
    received: round2(months.reduce((s, m) => s + m.received, 0)),
    refunded: round2(months.reduce((s, m) => s + m.refunded, 0)),
    billCount,
  };

  // This month against last month (always calendar months around today).
  const thisKey = monthKey(today);
  const prevKey = shiftMonth(thisKey, -1);
  const billedIn = (key: string) => round2(liveBills.filter((b) => monthKey(b.billDate) === key).reduce((s, b) => s + num(b.grandTotal), 0));
  const receivedIn = (key: string) =>
    round2(payments.filter((p) => moneyIn(p) && monthKey(p.paymentDate) === key).reduce((s, p) => s + num(p.amount), 0));

  // Money to collect, by how long ago the bill was made.
  const owing = liveBills.filter((b) => num(b.balanceDue) > 0.005);
  const bucketDefs = [
    { label: "Up to 15 days", max: 15 },
    { label: "16 to 30 days", max: 30 },
    { label: "31 to 45 days", max: 45 },
    { label: "Over 45 days", max: Infinity },
  ];
  const buckets = bucketDefs.map((d) => ({ label: d.label, amount: 0, count: 0 }));
  for (const b of owing) {
    const age = daysBetween(b.billDate || today, today);
    const i = bucketDefs.findIndex((d) => age <= d.max);
    buckets[i].amount += num(b.balanceDue);
    buckets[i].count += 1;
  }
  for (const bk of buckets) bk.amount = round2(bk.amount);

  // Who owes the most.
  const byCustomer = new Map<string, { key: string; customerId: string | null; name: string; amount: number; bills: number }>();
  for (const b of owing) {
    const key = b.customerId || `name:${(b.customerName || "").trim().toLowerCase()}`;
    const row = byCustomer.get(key) || { key, customerId: b.customerId || null, name: b.customerName || "Customer", amount: 0, bills: 0 };
    row.amount += num(b.balanceDue);
    row.bills += 1;
    byCustomer.set(key, row);
  }
  const topCustomers = [...byCustomer.values()]
    .map((r) => ({ ...r, amount: round2(r.amount) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);

  const holding = bills.filter((b) => b.status !== "CANCELLED" && num(b.securityDepositHeld) > 0.005);

  const recentPayments = payments
    .filter((p) => !p.isReversed)
    .slice()
    .sort((a, b) => String(b.paymentDate).localeCompare(String(a.paymentDate)))
    .slice(0, 6)
    .map((p) => ({
      id: p.id,
      date: String(p.paymentDate || "").slice(0, 10),
      customerName: p.customerName || "Customer",
      amount: round2(num(p.amount)),
      type: p.paymentType,
      method: p.paymentMethod,
      billId: p.billId || null,
    }));

  return {
    today,
    financialYear: { label: fy.label, start: fy.start, end: fy.end, choice },
    months,
    yearTotals,
    thisMonth: {
      label: fullMonthLabel(thisKey),
      billed: billedIn(thisKey),
      received: receivedIn(thisKey),
      previousLabel: fullMonthLabel(prevKey),
      previousBilled: billedIn(prevKey),
      previousReceived: receivedIn(prevKey),
    },
    receivables: { total: round2(owing.reduce((s, b) => s + num(b.balanceDue), 0)), billCount: owing.length, buckets },
    depositsHeld: { total: round2(holding.reduce((s, b) => s + num(b.securityDepositHeld), 0)), billCount: holding.length },
    topCustomers,
    recentPayments,
  };
}
