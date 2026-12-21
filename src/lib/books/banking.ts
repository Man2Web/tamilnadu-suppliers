// ============================================================================
// Cash and bank books. Every rupee that moves is one ledger line in one
// account: customer payments (in; deposit returned is out), expenses (out),
// payments made to vendors (out), and money entries (moved between accounts,
// owner or other money in and out). A payment's account is the account that
// takes its payment method (Cash -> Cash in hand, UPI -> bank, ...).
// Pure functions so the books can be tested without a server.
// ============================================================================

import type { Payment } from "@/lib/types";
import type { Expense, MoneyAccount, MoneyEntry, MoneyEntryType, MoneyMethod, VendorPayment } from "@/lib/types/modules";
import { expenseCategoryLabel } from "./expenseCategories";

export const MONEY_METHODS: Array<{ key: MoneyMethod; label: string }> = [
  { key: "CASH", label: "Cash" },
  { key: "UPI", label: "UPI" },
  { key: "BANK_TRANSFER", label: "Bank transfer" },
  { key: "ONLINE", label: "Online" },
  { key: "CHEQUE", label: "Cheque" },
  { key: "CARD", label: "Card" },
];
export const isMoneyMethod = (v: unknown): v is MoneyMethod => typeof v === "string" && MONEY_METHODS.some((m) => m.key === v);
export const moneyMethodLabel = (k?: string | null) => MONEY_METHODS.find((m) => m.key === k)?.label || "Other";

export const ENTRY_TYPES: Array<{ key: MoneyEntryType; label: string; direction: "in" | "out" | "move" }> = [
  { key: "TRANSFER", label: "Moved between accounts", direction: "move" },
  { key: "OWNER_IN", label: "Owner put money in", direction: "in" },
  { key: "OWNER_OUT", label: "Owner took money out", direction: "out" },
  { key: "OTHER_IN", label: "Loan or other income in", direction: "in" },
  { key: "OTHER_OUT", label: "Loan repaid or other money out", direction: "out" },
];
export const entryTypeLabel = (k: MoneyEntryType) => ENTRY_TYPES.find((t) => t.key === k)?.label || k;

export type LedgerSource = "CUSTOMER_PAYMENT" | "EXPENSE" | "VENDOR_PAYMENT" | "MONEY_ENTRY";

export interface LedgerLine {
  /** Unique per line (a transfer has two lines). */
  key: string;
  source: LedgerSource;
  sourceId: string;
  date: string;
  /** null when no account takes this payment method. */
  accountId: string | null;
  method: string | null;
  details: string;
  reference: string | null;
  moneyIn: number;
  moneyOut: number;
  href: string | null;
  /** Money entries can be deleted from the statement. */
  deletable: boolean;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const day = (d?: string | null) => String(d || "").slice(0, 10);

/**
 * Which account takes a payment method. Online (customer card and online payments) and Card (shop
 * spending paid by card) fall back to the bank-transfer account; anything unknown goes to cash.
 */
export function accountForMethod(accounts: MoneyAccount[], method?: string | null): string | null {
  const active = accounts.filter((a) => a.isActive);
  const find = (m: string) => active.find((a) => a.usedFor.includes(m as MoneyMethod))?.id || null;
  const m = String(method || "CASH").toUpperCase();
  return find(m) || (m === "ONLINE" || m === "CARD" ? find("BANK_TRANSFER") : null) || (!isMoneyMethod(m) ? find("CASH") : null);
}

/** An account counts in the totals while it is on, or while money is still left in it (a switched-off account). */
export const countsInTotals = (account: MoneyAccount, balance: number) => account.isActive || Math.abs(balance) > 0.005;

const wholeRupees = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Math.round(n || 0));

/** "₹10,000 in and ₹2,000 out are not in any account." – the same words on Cash and bank and on Home. */
export function notInAnyAccountWords(moneyIn: number, moneyOut: number): string {
  const hasIn = Math.abs(moneyIn) > 0.005;
  const hasOut = Math.abs(moneyOut) > 0.005;
  if (hasIn && hasOut) return `${wholeRupees(moneyIn)} in and ${wholeRupees(moneyOut)} out are not in any account.`;
  if (hasIn) return `${wholeRupees(moneyIn)} in is not in any account.`;
  if (hasOut) return `${wholeRupees(moneyOut)} out is not in any account.`;
  return "";
}

const PAYMENT_WORDS: Record<string, string> = {
  RENTAL_PAYMENT: "Rent received",
  ADVANCE: "Advance received",
  SECURITY_DEPOSIT: "Deposit received",
  DAMAGE_SETTLEMENT: "Damage charge received",
  DEPOSIT_REFUND: "Deposit returned",
  REFUND: "Money given back",
};

export function buildLedger(input: {
  accounts: MoneyAccount[];
  payments?: Payment[];
  expenses?: Expense[];
  vendorPayments?: VendorPayment[];
  entries?: MoneyEntry[];
  billNumbers?: Record<string, string>;
}): LedgerLine[] {
  const { accounts } = input;
  const lines: LedgerLine[] = [];

  for (const p of input.payments || []) {
    if (p.isReversed) continue;
    // TDS cut by the customer settles the bill, but no money came in, so it is not in cash or bank
    if (p.paymentType === "TDS") continue;
    const out = p.paymentType === "DEPOSIT_REFUND" || p.paymentType === "REFUND";
    const billNo = p.billId ? input.billNumbers?.[p.billId] : undefined;
    const amount = num(p.amount);
    lines.push({
      key: `cp:${p.id}`,
      source: "CUSTOMER_PAYMENT",
      sourceId: p.id,
      date: day(p.paymentDate),
      accountId: p.moneyAccountId || accountForMethod(accounts, p.paymentMethod),
      method: p.paymentMethod,
      details: `${PAYMENT_WORDS[p.paymentType] || "Payment received"} ${out ? "to" : "from"} ${p.customerName || "customer"}${billNo ? ` (${billNo})` : ""}`,
      reference: p.paymentNumber || null,
      moneyIn: out ? 0 : amount,
      moneyOut: out ? amount : 0,
      href: p.billId ? `/bills/${p.billId}` : null,
      deletable: false,
    });
  }

  for (const e of input.expenses || []) {
    lines.push({
      key: `ex:${e.id}`,
      source: "EXPENSE",
      sourceId: e.id,
      date: day(e.expenseDate),
      accountId: e.moneyAccountId || accountForMethod(accounts, e.paidThrough),
      method: e.paidThrough,
      details: `${expenseCategoryLabel(e.category)}${e.paidTo ? ` – ${e.paidTo}` : ""}`,
      reference: e.expenseNumber,
      moneyIn: 0,
      moneyOut: num(e.amount),
      href: "/expenses",
      deletable: false,
    });
  }

  for (const v of input.vendorPayments || []) {
    lines.push({
      key: `vp:${v.id}`,
      source: "VENDOR_PAYMENT",
      sourceId: v.id,
      date: day(v.paymentDate),
      accountId: v.moneyAccountId || accountForMethod(accounts, v.paidThrough),
      method: v.paidThrough,
      details: `Paid to ${v.vendorName}`,
      reference: v.paymentNumber,
      moneyIn: 0,
      moneyOut: num(v.amount),
      href: "/purchases/payments",
      deletable: false,
    });
  }

  const nameOf = (id?: string | null) => accounts.find((a) => a.id === id)?.name || "another account";
  for (const m of input.entries || []) {
    const amount = num(m.amount);
    const note = m.notes ? ` – ${m.notes}` : "";
    if (m.entryType === "TRANSFER") {
      lines.push({
        key: `me:${m.id}:out`,
        source: "MONEY_ENTRY",
        sourceId: m.id,
        date: day(m.entryDate),
        accountId: m.fromAccountId || null,
        method: null,
        details: `Moved to ${nameOf(m.toAccountId)}${note}`,
        reference: m.entryNumber,
        moneyIn: 0,
        moneyOut: amount,
        href: null,
        deletable: true,
      });
      lines.push({
        key: `me:${m.id}:in`,
        source: "MONEY_ENTRY",
        sourceId: m.id,
        date: day(m.entryDate),
        accountId: m.toAccountId || null,
        method: null,
        details: `Moved from ${nameOf(m.fromAccountId)}${note}`,
        reference: m.entryNumber,
        moneyIn: amount,
        moneyOut: 0,
        href: null,
        deletable: true,
      });
    } else {
      const isIn = m.entryType === "OWNER_IN" || m.entryType === "OTHER_IN";
      lines.push({
        key: `me:${m.id}`,
        source: "MONEY_ENTRY",
        sourceId: m.id,
        date: day(m.entryDate),
        accountId: (isIn ? m.toAccountId : m.fromAccountId) || null,
        method: null,
        details: `${entryTypeLabel(m.entryType)}${note}`,
        reference: m.entryNumber,
        moneyIn: isIn ? amount : 0,
        moneyOut: isIn ? 0 : amount,
        href: null,
        deletable: true,
      });
    }
  }

  // Oldest first; on the same day money in before money out, then by reference.
  return lines.sort(
    (a, b) => a.date.localeCompare(b.date) || b.moneyIn - a.moneyIn || String(a.reference || "").localeCompare(String(b.reference || ""))
  );
}

/** Lines that count for an account: its own, on or after its opening date. */
export const linesFor = (account: MoneyAccount, lines: LedgerLine[]) =>
  lines.filter((l) => l.accountId === account.id && l.date >= day(account.openingDate));

export function balanceOf(account: MoneyAccount, lines: LedgerLine[], upTo?: string): number {
  const own = linesFor(account, lines).filter((l) => !upTo || l.date <= upTo);
  return round2(num(account.openingBalance) + own.reduce((s, l) => s + l.moneyIn - l.moneyOut, 0));
}

export interface AccountSummary {
  account: MoneyAccount;
  balance: number;
  monthIn: number;
  monthOut: number;
  lastDate: string | null;
}

export function summarizeAccounts(accounts: MoneyAccount[], lines: LedgerLine[], today: string): AccountSummary[] {
  const month = today.slice(0, 7);
  return accounts.map((account) => {
    const own = linesFor(account, lines);
    const thisMonth = own.filter((l) => l.date.slice(0, 7) === month);
    return {
      account,
      balance: balanceOf(account, lines, today),
      monthIn: round2(thisMonth.reduce((s, l) => s + l.moneyIn, 0)),
      monthOut: round2(thisMonth.reduce((s, l) => s + l.moneyOut, 0)),
      lastDate: own.length ? own[own.length - 1].date : null,
    };
  });
}

/** Money that no account takes (a payment method no account is set to receive). */
export function unassigned(lines: LedgerLine[]) {
  const none = lines.filter((l) => l.accountId === null);
  const methods = [...new Set(none.map((l) => l.method).filter(Boolean))] as string[];
  return {
    count: none.length,
    moneyIn: round2(none.reduce((s, l) => s + l.moneyIn, 0)),
    moneyOut: round2(none.reduce((s, l) => s + l.moneyOut, 0)),
    methods,
  };
}

export interface StatementLine extends LedgerLine {
  balance: number;
}

export interface Statement {
  account: MoneyAccount;
  from: string;
  to: string;
  opening: number;
  moneyIn: number;
  moneyOut: number;
  closing: number;
  lines: StatementLine[];
  /** The period starts before the account's opening date; earlier money is covered by the opening balance. */
  startsBeforeOpening: boolean;
}

/** Account statement (cash book / bank book) for a period, with a running balance. */
export function statementFor(account: MoneyAccount, lines: LedgerLine[], from: string, to: string): Statement {
  const own = linesFor(account, lines);
  const opening = round2(num(account.openingBalance) + own.filter((l) => l.date < from).reduce((s, l) => s + l.moneyIn - l.moneyOut, 0));
  let running = opening;
  const inPeriod: StatementLine[] = own
    .filter((l) => l.date >= from && l.date <= to)
    .map((l) => {
      running = round2(running + l.moneyIn - l.moneyOut);
      return { ...l, balance: running };
    });
  const moneyIn = round2(inPeriod.reduce((s, l) => s + l.moneyIn, 0));
  const moneyOut = round2(inPeriod.reduce((s, l) => s + l.moneyOut, 0));
  return {
    account,
    from,
    to,
    opening,
    moneyIn,
    moneyOut,
    closing: round2(opening + moneyIn - moneyOut),
    lines: inPeriod,
    startsBeforeOpening: from < day(account.openingDate),
  };
}
