// ============================================================================
// Customer statement (Zoho Books "Customer statement"): what one customer was
// billed and paid in a period, with the opening balance, a running balance and
// the closing balance in plain words. Also the WhatsApp texts for the statement
// and for payment reminders.
// Pure functions over bills and payments, so they work on the server, in the
// browser and in tests.
// ============================================================================

import type { Bill, Company, Payment } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { phoneDigits } from "@/lib/utils/phone";
import { financialYearOf, isLiveBill } from "./dashboard";

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (d?: string | null) => String(d || "").slice(0, 10);

// ---------------------------------------------------------------------------
// Period
// ---------------------------------------------------------------------------

export type StatementPeriod = "this-year" | "last-year" | "dates";

export interface StatementRange {
  period: StatementPeriod;
  from: string;
  to: string;
  /** "FY 2026–27" or "1 Apr 2026 to 21 Dec 2026" */
  label: string;
}

const isDay = (d: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};

/** The dates for a period choice. Indian financial year: 1 April to 31 March. */
export function statementRange(
  period: string | null | undefined,
  today: string,
  custom?: { from?: string | null; to?: string | null }
): StatementRange | { error: string } {
  if (period === "dates") {
    const from = day(custom?.from);
    const to = day(custom?.to);
    if (!isDay(from) || !isDay(to)) return { error: "Choose both dates: From and To." };
    if (from > to) return { error: "The From date cannot be after the To date." };
    return { period: "dates", from, to, label: `${dateText(from)} to ${dateText(to)}` };
  }
  const fy = financialYearOf(today, period === "last-year" ? "previous" : "current");
  return { period: period === "last-year" ? "last-year" : "this-year", from: fy.start, to: fy.end, label: fy.label };
}

// ---------------------------------------------------------------------------
// Statement
// ---------------------------------------------------------------------------

export type StatementLineKind = "BILL" | "FROM_DEPOSIT" | "PAYMENT" | "TDS" | "REFUND";

export interface CustomerStatementLine {
  key: string;
  date: string;
  kind: StatementLineKind;
  /** Plain words: "Bill", "Payment received", "TDS held by you", "Money given back" */
  details: string;
  /** Receipt / payment number or bill number */
  reference: string | null;
  /** How it was paid (Cash, UPI …) */
  method: string | null;
  billId: string | null;
  billNumber: string | null;
  /** Bill amount: what the customer owes goes up by this */
  billAmount: number;
  /** Paid: what the customer owes goes down by this. Money given back is a minus here. */
  paid: number;
  /** What the customer owes after this line (minus = paid more than the bills) */
  balance: number;
}

export interface StatementDeposits {
  /** Deposit held at the start of the period */
  opening: number;
  /** Deposit taken in the period */
  received: number;
  /** Deposit given back in the period */
  givenBack: number;
  /** Deposit still held at the end of the period */
  held: number;
}

export interface CustomerStatement {
  customerId: string;
  from: string;
  to: string;
  /** What the customer owed before the from-date (minus = paid more than the bills) */
  opening: number;
  /** Bills in the period */
  billed: number;
  billCount: number;
  /** Money received against bills (rent, advance, damage charges) */
  received: number;
  /** TDS the customer cut (settles the bill, no money comes in) */
  tds: number;
  /** Money given back to the customer */
  refunded: number;
  /** Bill paid from the security deposit (old records) */
  fromDeposit: number;
  /** received + tds + fromDeposit - refunded */
  paidTotal: number;
  /** opening + billed - paidTotal */
  closing: number;
  lines: CustomerStatementLine[];
  /** Security deposit: kept apart, never in the balance */
  deposits: StatementDeposits;
}

export const METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  ONLINE: "Online",
  CARD: "Card",
  OTHER: "Other",
};

const PAYMENT_WORDS: Record<string, string> = {
  RENTAL_PAYMENT: "Payment received",
  ADVANCE: "Advance received",
  DAMAGE_SETTLEMENT: "Damage charges received",
};

/** Same-day order: the bill first, then what was paid on it, then money given back. */
const KIND_ORDER: Record<StatementLineKind, number> = { BILL: 0, FROM_DEPOSIT: 1, PAYMENT: 2, TDS: 3, REFUND: 4 };

/** Live bills of this customer (not cancelled, not draft). */
export function customerLiveBills(customerId: string, bills: Bill[]): Bill[] {
  return bills.filter((b) => b.customerId === customerId && isLiveBill(b));
}

/**
 * Payments that belong to this customer's statement: not taken back, and on one of the customer's live bills
 * (payments on a cancelled or draft bill are left out with the bill). A payment without a bill counts when it
 * is the customer's.
 */
function customerPayments(customerId: string, liveBillIds: Set<string>, payments: Payment[]): Payment[] {
  return payments.filter((p) => !p.isReversed && (p.billId ? liveBillIds.has(p.billId) : p.customerId === customerId));
}

/**
 * The customer's statement for `from`..`to` (YYYY-MM-DD, both days included).
 * Bills count at their current grand total on the bill date. When the dates cover everything, the closing
 * balance equals the sum of balanceDue minus customerCredit over the customer's live bills.
 */
export function buildCustomerStatement(input: { customerId: string; bills: Bill[]; payments: Payment[]; from: string; to: string }): CustomerStatement {
  const { customerId, from, to } = input;
  const bills = customerLiveBills(customerId, input.bills);
  const billsById = new Map(bills.map((b) => [b.id, b]));
  const payments = customerPayments(customerId, new Set(billsById.keys()), input.payments);

  type Entry = Omit<CustomerStatementLine, "balance"> & { order: string };
  const entries: Entry[] = [];

  for (const b of bills) {
    const date = day(b.billDate);
    entries.push({
      key: `bill-${b.id}`,
      date,
      kind: "BILL",
      details: "Bill",
      reference: b.billNumber || null,
      method: null,
      billId: b.id,
      billNumber: b.billNumber || null,
      billAmount: round2(num(b.grandTotal)),
      paid: 0,
      order: String(b.createdAt || ""),
    });
    // Old records: part of the bill paid from the security deposit (counted as paid on the bill)
    const fromDeposit = round2(num(b.depositAdjustment));
    if (fromDeposit > 0.005) {
      entries.push({
        key: `deposit-${b.id}`,
        date,
        kind: "FROM_DEPOSIT",
        details: "Paid from your security deposit",
        reference: b.billNumber || null,
        method: null,
        billId: b.id,
        billNumber: b.billNumber || null,
        billAmount: 0,
        paid: fromDeposit,
        order: String(b.createdAt || ""),
      });
    }
  }

  const deposits: StatementDeposits = { opening: 0, received: 0, givenBack: 0, held: 0 };

  for (const p of payments) {
    const date = day(p.paymentDate || p.createdAt);
    const amount = round2(num(p.amount));
    const bill = p.billId ? billsById.get(p.billId) : undefined;
    const base = {
      date,
      reference: p.paymentNumber || null,
      method: METHOD_LABELS[String(p.paymentMethod)] || null,
      billId: bill?.id || null,
      billNumber: bill?.billNumber || null,
      order: String(p.createdAt || ""),
    };

    // Security deposit: kept apart from the balance
    if (p.paymentType === "SECURITY_DEPOSIT" || p.paymentType === "DEPOSIT_REFUND") {
      const sign = p.paymentType === "SECURITY_DEPOSIT" ? 1 : -1;
      if (date < from) deposits.opening += sign * amount;
      else if (date <= to) {
        if (sign > 0) deposits.received += amount;
        else deposits.givenBack += amount;
      }
      continue;
    }

    if (p.paymentType === "RENTAL_PAYMENT" || p.paymentType === "ADVANCE" || p.paymentType === "DAMAGE_SETTLEMENT") {
      entries.push({ ...base, key: `pay-${p.id}`, kind: "PAYMENT", details: PAYMENT_WORDS[p.paymentType], billAmount: 0, paid: amount });
    } else if (p.paymentType === "TDS") {
      entries.push({ ...base, key: `pay-${p.id}`, kind: "TDS", details: "TDS held by you", method: null, billAmount: 0, paid: amount });
    } else if (p.paymentType === "REFUND") {
      entries.push({ ...base, key: `pay-${p.id}`, kind: "REFUND", details: "Money given back", billAmount: 0, paid: -amount });
    }
  }

  entries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.order.localeCompare(b.order) ||
      String(a.reference || "").localeCompare(String(b.reference || ""))
  );

  const opening = round2(entries.filter((e) => e.date < from).reduce((s, e) => s + e.billAmount - e.paid, 0));
  let running = opening;
  const lines: CustomerStatementLine[] = entries
    .filter((e) => e.date >= from && e.date <= to)
    .map((e) => {
      running = round2(running + e.billAmount - e.paid);
      const line: CustomerStatementLine & { order?: string } = { ...e, balance: running };
      delete line.order;
      return line;
    });

  const sum = (kind: StatementLineKind, f: (l: CustomerStatementLine) => number) =>
    round2(lines.filter((l) => l.kind === kind).reduce((s, l) => s + f(l), 0));
  const billed = sum("BILL", (l) => l.billAmount);
  const received = sum("PAYMENT", (l) => l.paid);
  const tds = sum("TDS", (l) => l.paid);
  const refunded = sum("REFUND", (l) => -l.paid);
  const fromDeposit = sum("FROM_DEPOSIT", (l) => l.paid);
  const paidTotal = round2(received + tds + fromDeposit - refunded);

  deposits.opening = round2(deposits.opening);
  deposits.received = round2(deposits.received);
  deposits.givenBack = round2(deposits.givenBack);
  deposits.held = round2(deposits.opening + deposits.received - deposits.givenBack);

  return {
    customerId,
    from,
    to,
    opening,
    billed,
    billCount: lines.filter((l) => l.kind === "BILL").length,
    received,
    tds,
    refunded,
    fromDeposit,
    paidTotal,
    closing: round2(opening + billed - paidTotal),
    lines,
    deposits,
  };
}

/** What the customer owes today over all their live bills (minus = paid more than the bills). */
export function customerBalanceNow(customerId: string, bills: Bill[], payments: Payment[]): number {
  return buildCustomerStatement({ customerId, bills, payments, from: "0000-01-01", to: "9999-12-31" }).closing;
}

// ---------------------------------------------------------------------------
// Company shown on the statement
// ---------------------------------------------------------------------------

export interface StatementCompany {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
}

/** The company of the customer's latest live bill (else the first active company). */
export function statementCompany(customerId: string, bills: Bill[], companies: Company[]): StatementCompany | null {
  const latest = customerLiveBills(customerId, bills).sort(
    (a, b) => day(b.billDate).localeCompare(day(a.billDate)) || String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  )[0];
  const saved = latest ? companies.find((c) => c.id === latest.companyId) : companies.find((c) => c.isActive !== false) || companies[0];
  const snap: Partial<Company> = latest?.companySnapshot || {};
  const pick = (k: "name" | "address" | "phone" | "email" | "gstin") => String(saved?.[k] || snap[k] || "").trim();
  const name = String(saved?.displayName || saved?.name || snap.displayName || snap.name || "").trim();
  if (!name && !saved && !latest) return null;
  return { name: name || pick("name"), address: pick("address"), phone: pick("phone"), email: pick("email"), gstin: pick("gstin") };
}

// ---------------------------------------------------------------------------
// Words and WhatsApp
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-21" → "21 Dec 2026" (same on the server and in the browser). */
export function dateText(d?: string | null): string {
  const s = day(d);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
}

/** The balance in words a customer understands. */
export function balanceWords(balance: number): { text: string; tone: "owe" | "extra" | "clear" } {
  const b = round2(balance);
  if (b > 0.005) return { text: `You owe ${formatINR(b)}`, tone: "owe" };
  if (b < -0.005) return { text: `You paid ${formatINR(-b)} more than your bills`, tone: "extra" };
  return { text: "Nothing to pay. All bills are paid.", tone: "clear" };
}

/** WhatsApp number (with 91) for a phone, or null when there is no usable number. */
export function whatsAppNumber(...phones: Array<string | null | undefined>): string | null {
  for (const phone of phones) {
    const digits = phoneDigits(phone);
    if (digits.length === 10) return `91${digits}`;
    if (digits.length > 10 && digits.length <= 15) return digits;
  }
  return null;
}

/** wa.me link that opens a chat with the text typed in, or null when there is no usable number. */
export function whatsAppLink(text: string, ...phones: Array<string | null | undefined>): string | null {
  const number = whatsAppNumber(...phones);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null;
}

const signature = (companyName?: string | null, companyPhone?: string | null) =>
  [String(companyName || "").trim(), String(companyPhone || "").trim()].filter(Boolean).join(", ");

/** Payment reminder for one bill (Money to collect). */
export function billReminderText(input: {
  customerName: string;
  balance: number;
  billNumber: string;
  billDate: string;
  companyName?: string | null;
  companyPhone?: string | null;
}): string {
  const sign = signature(input.companyName, input.companyPhone);
  return (
    `Dear ${input.customerName}, ${formatINR(input.balance)} is pending for bill ${input.billNumber} dated ${dateText(input.billDate)}. ` +
    `Kindly pay at the earliest.${sign ? ` – ${sign}` : ""}`
  );
}

/** Short statement summary for WhatsApp: period, opening, bills, paid, balance. */
export function statementWhatsAppText(input: {
  customerName: string;
  periodLabel: string;
  statement: Pick<CustomerStatement, "from" | "to" | "opening" | "billed" | "billCount" | "paidTotal" | "tds" | "refunded" | "closing">;
  companyName?: string | null;
  companyPhone?: string | null;
}): string {
  const s = input.statement;
  const lines = [
    `Dear ${input.customerName},`,
    `Your account statement${input.companyName ? ` from ${input.companyName}` : ""}`,
    `Period: ${dateText(s.from)} to ${dateText(s.to)} (${input.periodLabel})`,
  ];
  if (Math.abs(s.opening) > 0.005) lines.push(`Opening balance: ${formatINR(s.opening)}`);
  lines.push(`Bills: ${formatINR(s.billed)} (${s.billCount} ${s.billCount === 1 ? "bill" : "bills"})`);
  lines.push(`Paid: ${formatINR(s.paidTotal)}`);
  if (s.tds > 0.005) lines.push(`  (includes TDS held by you: ${formatINR(s.tds)})`);
  if (s.refunded > 0.005) lines.push(`  (after money given back: ${formatINR(s.refunded)})`);
  lines.push(`Balance: ${balanceWords(s.closing).text}`);
  const sign = signature(input.companyName, input.companyPhone);
  if (sign) lines.push(`– ${sign}`);
  return lines.join("\n");
}

/** Payment reminder from the statement: what is pending today and on which bills. */
export function customerReminderText(input: {
  customerName: string;
  dueNow: number;
  asOn: string;
  bills: Array<{ billNumber: string; billDate: string; balanceDue: number }>;
  companyName?: string | null;
  companyPhone?: string | null;
}): string {
  const lines = [`Dear ${input.customerName}, ${formatINR(input.dueNow)} is pending on your account as on ${dateText(input.asOn)}.`];
  const shown = input.bills.slice(0, 10);
  for (const b of shown) lines.push(`Bill ${b.billNumber} dated ${dateText(b.billDate)}: ${formatINR(b.balanceDue)}`);
  if (input.bills.length > shown.length) lines.push(`and ${input.bills.length - shown.length} more bills`);
  const listed = round2(input.bills.reduce((s, b) => s + num(b.balanceDue), 0));
  if (listed - input.dueNow > 0.005) lines.push(`Less extra paid on other bills: ${formatINR(listed - input.dueNow)}`);
  lines.push("Kindly pay at the earliest.");
  const sign = signature(input.companyName, input.companyPhone);
  if (sign) lines.push(`– ${sign}`);
  return lines.join("\n");
}
