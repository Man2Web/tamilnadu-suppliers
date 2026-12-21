// ============================================================================
// Owner's reports (Zoho Books style): GST report, Profit and loss, Balance
// sheet and TDS. Pure functions over bills, payments, purchases, expenses and
// the cash and bank books, so every figure can be tested without a server.
//
// Rules shared by all four reports:
// - A bill counts when it is raised (not a draft, not cancelled) – isLiveBill.
// - GST on a bill = its CGST/SGST/IGST + GST on extra days rent and late fees
//   (same rate). Damage and missing charges are added WITHOUT GST in this app.
// - GST on a purchase or expense is "input credit" only when the vendor's
//   GSTIN is saved with it. GST without a GSTIN cannot be claimed, so it stays
//   part of the cost.
// - Expenses in the "GST paid to government" category are not spending: they
//   take the GST owed down.
// - Company-wise: a bill and its payments belong to the bill's company; an
//   expense or purchase to its own company, or to the main company when it has
//   none (see companies.ts). Cash and bank are shared by all companies.
// ============================================================================

import type { Bill, Company, Payment } from "@/lib/types";
import type { Expense, MoneyAccount, Purchase, VendorPayment } from "@/lib/types/modules";
import { additionsGst, billTaxRatePercent, isGstRegistered } from "@/lib/calculations/financial";
import { countsInTotals, summarizeAccounts, type LedgerLine } from "./banking";
import { financialYearOf, isLiveBill, type FinancialYearChoice } from "./dashboard";
import { GST_PAID_CATEGORY, expenseCategoryLabel } from "./expenseCategories";
import { computePayables } from "./payables";
import { companyLabel, mainCompany, recordCompanyId } from "./companies";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const day = (d?: string | null) => String(d || "").slice(0, 10);
const sum = <T>(rows: T[], f: (r: T) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
const hasGstin = (v?: string | null) => String(v || "").trim().length > 0;

/** A company a report is for (null in a report = all companies together). */
export interface ReportCompanyRef {
  id: string;
  name: string;
}

type CompanyInfo = Pick<Company, "id" | "name" | "displayName"> & { isActive?: boolean; createdAt?: string };

const companyRef = (companies: CompanyInfo[] | undefined, id: string | null | undefined): ReportCompanyRef | null => {
  if (!id) return null;
  const c = (companies || []).find((x) => x.id === id);
  return { id, name: c ? companyLabel(c) : "" };
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ----------------------------------------------------------------------------
// Periods
// ----------------------------------------------------------------------------

export interface ReportPeriod {
  from: string;
  to: string;
  label: string;
}

export const isMonthKey = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const isDateKey = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`));

/** A calendar month: "2026-12" → 1 Dec 2026 to 31 Dec 2026, "December 2026". */
export function monthPeriod(key: string): ReportPeriod {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, "0")}`, label: `${MONTHS[m - 1]} ${y}` };
}

/** The Indian financial year (1 April to 31 March) holding `today`, or the one before it. */
export function financialYearPeriod(today: string, choice: FinancialYearChoice = "current"): ReportPeriod {
  const fy = financialYearOf(today, choice);
  return { from: fy.start, to: fy.end, label: fy.label };
}

const inPeriod = (d: string | null | undefined, p: { from: string; to: string }) => {
  const x = day(d);
  return !!x && x >= p.from && x <= p.to;
};

// ----------------------------------------------------------------------------
// GST on one bill
// ----------------------------------------------------------------------------

export interface BillGstParts {
  /** GST rate in percent (CGST + SGST, or IGST). */
  rate: number;
  interState: boolean;
  /** Value before GST: items and charges less discount, plus extra days rent and late fees. */
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  /** Extra days rent and late fees (before GST). */
  extraRent: number;
  /** Damage and missing charges: added without GST. */
  damage: number;
  /** The bill's total minus (value before GST + GST + damage charges): the rounding to the rupee. */
  roundOff: number;
}

export function billGstParts(bill: Bill): BillGstParts {
  const rate = billTaxRatePercent(bill);
  const extraDays = num(bill.additionalRentalCharges);
  const lateFees = num(bill.lateFeeCharges);
  const extraRent = round2(extraDays + lateFees);
  const extraGst = additionsGst(extraDays, lateFees, rate);
  const interState = num(bill.igstRate) > 0 || num(bill.igstAmount) > 0;
  const extraC = interState ? 0 : round2(extraGst / 2);
  const extraS = interState ? 0 : round2(extraGst - extraC);
  const cgst = round2(num(bill.cgstAmount) + extraC);
  const sgst = round2(num(bill.sgstAmount) + extraS);
  const igst = round2(num(bill.igstAmount) + (interState ? extraGst : 0));
  const taxable = round2(num(bill.taxableAmount) + extraRent);
  const tax = round2(cgst + sgst + igst);
  const damage = round2(num(bill.approvedDamageCharges) + num(bill.approvedMissingCharges));
  return {
    rate,
    interState,
    taxable,
    cgst,
    sgst,
    igst,
    tax,
    extraRent,
    damage,
    roundOff: round2(num(bill.grandTotal) - taxable - tax - damage),
  };
}

// ----------------------------------------------------------------------------
// GST report (GSTR-1 tables and a GSTR-3B summary for one month)
// ----------------------------------------------------------------------------

export interface GstAmounts {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
}

export interface GstB2bRow extends GstAmounts {
  billId: string;
  billNumber: string;
  billDate: string;
  customerName: string;
  customerGstin: string;
  placeOfSupply: string;
  rate: number;
  /** Damage and missing charges on this bill (no GST). */
  damage: number;
  /** The bill's full total. */
  total: number;
}

export interface GstB2cRow extends GstAmounts {
  placeOfSupply: string;
  rate: number;
  billCount: number;
}

export interface GstHsnRow extends GstAmounts {
  sacCode: string;
  rate: number;
  billCount: number;
}

export interface GstInputLine {
  date: string;
  kind: "Purchase" | "Expense";
  number: string;
  vendorName: string;
  vendorGstin: string;
  vendorInvoice: string;
  /** Value before GST. */
  value: number;
  gst: number;
}

export interface GstPaidLine {
  date: string;
  number: string;
  paidTo: string;
  reference: string;
  amount: number;
}

export interface GstReport {
  month: ReportPeriod & { key: string };
  company: { id: string; name: string; legalName: string; gstin: string; state: string; sacCode: string } | null;
  /** GST companies to choose from (the picker shows when there is more than one). */
  gstCompanies: Array<{ id: string; name: string }>;
  b2b: GstB2bRow[];
  b2bTotals: GstAmounts & { billCount: number; damage: number; total: number };
  b2c: GstB2cRow[];
  b2cTotals: GstAmounts & { billCount: number };
  hsn: GstHsnRow[];
  hsnTotals: GstAmounts & { billCount: number };
  sacMissing: boolean;
  damage: { total: number; billCount: number };
  summary: {
    collected: GstAmounts;
    inputFromPurchases: number;
    inputFromExpenses: number;
    inputCredit: number;
    paidToGovernment: number;
    /** collected − input credit − paid. */
    balance: number;
    toPay: number;
    extraCredit: number;
    /** Input credit and GST paid are for all companies together: with two or more GST companies, say so. */
    sharedAcrossCompanies: boolean;
  };
  inputLines: GstInputLine[];
  paidLines: GstPaidLine[];
}

const emptyAmounts = (): GstAmounts => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 });
const addAmounts = (a: GstAmounts, b: GstAmounts) => {
  a.taxable += b.taxable;
  a.cgst += b.cgst;
  a.sgst += b.sgst;
  a.igst += b.igst;
  a.tax += b.tax;
};
const roundAmounts = <T extends GstAmounts>(a: T): T => ({
  ...a,
  taxable: round2(a.taxable),
  cgst: round2(a.cgst),
  sgst: round2(a.sgst),
  igst: round2(a.igst),
  tax: round2(a.tax),
});

/** GST on purchases and expenses (with the vendor's GSTIN) dated in the period: the input credit lines. */
function inputCreditLines(purchases: Purchase[], expenses: Expense[], period: { from: string; to: string }): GstInputLine[] {
  const lines: GstInputLine[] = [];
  for (const p of purchases) {
    if (!inPeriod(p.purchaseDate, period) || !hasGstin(p.vendorGstin) || !(num(p.gstAmount) > 0)) continue;
    lines.push({
      date: day(p.purchaseDate),
      kind: "Purchase",
      number: p.purchaseNumber,
      vendorName: p.vendorName,
      vendorGstin: String(p.vendorGstin).trim().toUpperCase(),
      vendorInvoice: p.vendorInvoiceNumber || "",
      value: round2(num(p.totalAmount) - num(p.gstAmount)),
      gst: round2(num(p.gstAmount)),
    });
  }
  for (const e of expenses) {
    if (e.category === GST_PAID_CATEGORY) continue;
    if (!inPeriod(e.expenseDate, period) || !hasGstin(e.vendorGstin) || !(num(e.gstAmount) > 0)) continue;
    lines.push({
      date: day(e.expenseDate),
      kind: "Expense",
      number: e.expenseNumber,
      vendorName: e.paidTo || expenseCategoryLabel(e.category),
      vendorGstin: String(e.vendorGstin).trim().toUpperCase(),
      vendorInvoice: e.reference || "",
      value: round2(num(e.amount) - num(e.gstAmount)),
      gst: round2(num(e.gstAmount)),
    });
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
}

const gstPaidLines = (expenses: Expense[], period: { from: string; to: string }): GstPaidLine[] =>
  expenses
    .filter((e) => e.category === GST_PAID_CATEGORY && inPeriod(e.expenseDate, period))
    .map((e) => ({
      date: day(e.expenseDate),
      number: e.expenseNumber,
      paidTo: e.paidTo || "Government",
      reference: e.reference || "",
      amount: round2(num(e.amount)),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));

export function buildGstReport(input: {
  bills: Bill[];
  companies: Company[];
  purchases: Purchase[];
  expenses: Expense[];
  month: string;
  companyId?: string | null;
}): GstReport {
  const month = { key: input.month, ...monthPeriod(input.month) };
  const gstCompanies = input.companies.filter((c) => isGstRegistered(c.gstType));
  const company =
    gstCompanies.find((c) => c.id === input.companyId) || gstCompanies.find((c) => c.isActive) || gstCompanies[0] || null;

  const bills = company
    ? input.bills
        .filter((b) => isLiveBill(b) && b.companyId === company.id && inPeriod(b.billDate, month))
        .sort((a, b) => day(a.billDate).localeCompare(day(b.billDate)) || String(a.billNumber).localeCompare(String(b.billNumber)))
    : [];
  const homeState = company?.state || "Tamil Nadu";
  const sacCode = String(company?.sacCode || "").trim();

  const b2b: GstB2bRow[] = [];
  const b2cMap = new Map<string, GstB2cRow>();
  const hsnMap = new Map<number, GstHsnRow>();
  const collected = emptyAmounts();
  let damageTotal = 0;
  let damageBills = 0;

  for (const b of bills) {
    const g = billGstParts(b);
    const amounts: GstAmounts = { taxable: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, tax: g.tax };
    const placeOfSupply = String(b.supplyState || "").trim() || homeState;
    addAmounts(collected, amounts);
    if (g.damage > 0.005) {
      damageTotal += g.damage;
      damageBills += 1;
    }

    if (hasGstin(b.customerGstin)) {
      b2b.push({
        billId: b.id,
        billNumber: b.billNumber,
        billDate: day(b.billDate),
        customerName: b.customerName,
        customerGstin: String(b.customerGstin).trim().toUpperCase(),
        placeOfSupply,
        rate: g.rate,
        ...amounts,
        damage: g.damage,
        total: round2(num(b.grandTotal)),
      });
    } else {
      const key = `${placeOfSupply.toLowerCase()}|${g.rate}`;
      const row = b2cMap.get(key) || { placeOfSupply, rate: g.rate, billCount: 0, ...emptyAmounts() };
      addAmounts(row, amounts);
      row.billCount += 1;
      b2cMap.set(key, row);
    }

    const h = hsnMap.get(g.rate) || { sacCode, rate: g.rate, billCount: 0, ...emptyAmounts() };
    addAmounts(h, amounts);
    h.billCount += 1;
    hsnMap.set(g.rate, h);
  }

  const b2c = [...b2cMap.values()].map(roundAmounts).sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rate - b.rate);
  const hsn = [...hsnMap.values()].map(roundAmounts).sort((a, b) => a.rate - b.rate);
  const totalsOf = <T extends GstAmounts>(rows: T[]) => {
    const t = emptyAmounts();
    for (const r of rows) addAmounts(t, r);
    return roundAmounts(t);
  };

  // GSTR-3B: GST collected, input credit and GST already paid (purchases and expenses are for the whole business).
  const inputLines = company ? inputCreditLines(input.purchases, input.expenses, month) : [];
  const paidLines = company ? gstPaidLines(input.expenses, month) : [];
  const inputFromPurchases = sum(inputLines.filter((l) => l.kind === "Purchase"), (l) => l.gst);
  const inputFromExpenses = sum(inputLines.filter((l) => l.kind === "Expense"), (l) => l.gst);
  const inputCredit = round2(inputFromPurchases + inputFromExpenses);
  const paidToGovernment = sum(paidLines, (l) => l.amount);
  const c = roundAmounts(collected);
  const balance = round2(c.tax - inputCredit - paidToGovernment);

  return {
    month,
    company: company
      ? {
          id: company.id,
          name: company.displayName || company.name,
          legalName: company.name,
          gstin: company.gstin || "",
          state: homeState,
          sacCode,
        }
      : null,
    gstCompanies: gstCompanies.map((x) => ({ id: x.id, name: x.displayName || x.name })),
    b2b,
    b2bTotals: {
      ...totalsOf(b2b),
      billCount: b2b.length,
      damage: sum(b2b, (r) => r.damage),
      total: sum(b2b, (r) => r.total),
    },
    b2c,
    b2cTotals: { ...totalsOf(b2c), billCount: b2c.reduce((s, r) => s + r.billCount, 0) },
    hsn,
    hsnTotals: { ...totalsOf(hsn), billCount: hsn.reduce((s, r) => s + r.billCount, 0) },
    sacMissing: !!company && !sacCode,
    damage: { total: round2(damageTotal), billCount: damageBills },
    summary: {
      collected: c,
      inputFromPurchases,
      inputFromExpenses,
      inputCredit,
      paidToGovernment,
      balance,
      toPay: Math.max(0, balance),
      extraCredit: Math.max(0, round2(-balance)),
      sharedAcrossCompanies: gstCompanies.length > 1,
    },
    inputLines,
    paidLines,
  };
}

// ----------------------------------------------------------------------------
// Profit and loss
// ----------------------------------------------------------------------------

export interface ProfitLoss {
  period: ReportPeriod;
  /** The company chosen, or null for all companies together. */
  company: ReportCompanyRef | null;
  income: {
    /** Items and charges less discount, before GST. */
    rent: number;
    /** Extra days rent and late fees, before GST. */
    extraRent: number;
    /** Damage and missing charges (no GST). */
    damage: number;
    /** Bill totals rounded to the rupee. */
    roundOff: number;
    total: number;
    billCount: number;
  };
  spending: {
    categories: Array<{ key: string; label: string; amount: number; count: number }>;
    expensesTotal: number;
    /** Stock and goods bought (purchases), before GST that can be claimed. */
    stock: number;
    purchaseCount: number;
    total: number;
  };
  profit: number;
  /** GST on sales in the period (not income; shown for reference). */
  gstOnSales: number;
}

/** Spending on an expense: the amount, less GST that can be claimed back (vendor GSTIN saved). */
export const expenseCost = (e: Expense) => round2(num(e.amount) - (hasGstin(e.vendorGstin) ? num(e.gstAmount) : 0));
/** Cost of a purchase: its total, less GST that can be claimed back (vendor GSTIN saved). */
export const purchaseCost = (p: Purchase) => round2(num(p.totalAmount) - (hasGstin(p.vendorGstin) ? num(p.gstAmount) : 0));

export function buildProfitLoss(input: {
  bills: Bill[];
  expenses: Expense[];
  purchases: Purchase[];
  period: ReportPeriod;
  /** All companies (to find the main company and the chosen company's name). */
  companies?: CompanyInfo[];
  /** One company only; empty = all companies together. */
  companyId?: string | null;
}): ProfitLoss {
  const { period } = input;
  const companyId = input.companyId || null;
  const mainId = mainCompany(input.companies || [])?.id || null;
  // An expense or purchase with no company counts for the main company.
  const forCompany = (id: string | null | undefined) => !companyId || recordCompanyId(id, mainId) === companyId;
  const bills = input.bills.filter((b) => isLiveBill(b) && inPeriod(b.billDate, period) && (!companyId || b.companyId === companyId));
  let rent = 0;
  let extraRent = 0;
  let damage = 0;
  let roundOff = 0;
  let gstOnSales = 0;
  for (const b of bills) {
    const g = billGstParts(b);
    rent += num(b.taxableAmount);
    extraRent += g.extraRent;
    damage += g.damage;
    roundOff += g.roundOff;
    gstOnSales += g.tax;
  }
  const income = {
    rent: round2(rent),
    extraRent: round2(extraRent),
    damage: round2(damage),
    roundOff: round2(roundOff),
    total: round2(rent + extraRent + damage + roundOff),
    billCount: bills.length,
  };

  const byCategory = new Map<string, { key: string; label: string; amount: number; count: number }>();
  for (const e of input.expenses) {
    if (e.category === GST_PAID_CATEGORY || !inPeriod(e.expenseDate, period) || !forCompany(e.companyId)) continue;
    const row = byCategory.get(e.category) || { key: e.category, label: expenseCategoryLabel(e.category), amount: 0, count: 0 };
    row.amount += expenseCost(e);
    row.count += 1;
    byCategory.set(e.category, row);
  }
  const categories = [...byCategory.values()].map((r) => ({ ...r, amount: round2(r.amount) })).sort((a, b) => b.amount - a.amount);
  const expensesTotal = sum(categories, (r) => r.amount);
  const purchases = input.purchases.filter((p) => inPeriod(p.purchaseDate, period) && forCompany(p.companyId));
  const stock = sum(purchases, purchaseCost);
  const spendingTotal = round2(expensesTotal + stock);

  return {
    period,
    company: companyRef(input.companies, companyId),
    income,
    spending: { categories, expensesTotal, stock, purchaseCount: purchases.length, total: spendingTotal },
    profit: round2(income.total - spendingTotal),
    gstOnSales: round2(gstOnSales),
  };
}

// ----------------------------------------------------------------------------
// Balance sheet (as on a date)
// ----------------------------------------------------------------------------

export interface BalanceSheet {
  asOn: string;
  /**
   * The company chosen on the screen. The balance sheet is always for all companies together
   * (cash and bank are shared); this is only shown so the screen can say so.
   */
  company?: ReportCompanyRef | null;
  have: {
    accounts: Array<{ id: string; name: string; kind: "CASH" | "BANK"; balance: number }>;
    /** Money in minus out that no account takes (a payment type no account is set for). */
    notInAnyAccount: number;
    cashAndBank: number;
    toCollect: { total: number; billCount: number };
    /** TDS cut by customers up to the date (to claim in income tax). */
    tdsToClaim: { total: number; count: number };
    /** Paid to vendors more than their bills (advance to vendors). */
    paidToVendorsAhead: number;
    /** GST input credit above GST owed, to use later. */
    gstCredit: number;
    total: number;
  };
  owe: {
    vendors: { total: number; vendorCount: number };
    deposits: { total: number; billCount: number };
    customerExtra: { total: number; billCount: number };
    /** Money taken on bills not sent yet (drafts). */
    draftAdvances: { total: number; billCount: number };
    gstToPay: number;
    total: number;
  };
  gst: { collected: number; inputCredit: number; paidToGovernment: number };
  /** What you have − what you owe. */
  ownerMoney: number;
}

const towardBill = (t: string) => t === "RENTAL_PAYMENT" || t === "ADVANCE" || t === "DAMAGE_SETTLEMENT" || t === "TDS";

export function buildBalanceSheet(input: {
  asOn: string;
  bills: Bill[];
  payments: Payment[];
  purchases: Purchase[];
  vendorPayments: VendorPayment[];
  expenses: Expense[];
  accounts: MoneyAccount[];
  lines: LedgerLine[];
}): BalanceSheet {
  const { asOn } = input;
  const upTo = { from: "0000-01-01", to: asOn };

  // Cash and bank: the same balances as the Cash and bank page, on this date.
  const accounts = summarizeAccounts(input.accounts, input.lines, asOn)
    .filter((s) => day(s.account.openingDate) <= asOn && countsInTotals(s.account, s.balance))
    .map((s) => ({ id: s.account.id, name: s.account.name, kind: s.account.kind, balance: s.balance }));
  const loose = input.lines.filter((l) => l.accountId === null && l.date <= asOn);
  const notInAnyAccount = round2(loose.reduce((s, l) => s + l.moneyIn - l.moneyOut, 0));
  const cashAndBank = round2(sum(accounts, (a) => a.balance) + notInAnyAccount);

  // Bills on the date: today's figures (balance, extra paid, deposit) with later payments taken off.
  const live = input.payments.filter((p) => !p.isReversed);
  const later = new Map<string, Payment[]>();
  for (const p of live) {
    if (!p.billId || day(p.paymentDate) <= asOn) continue;
    later.set(p.billId, [...(later.get(p.billId) || []), p]);
  }
  const toCollect = { total: 0, billCount: 0 };
  const customerExtra = { total: 0, billCount: 0 };
  const deposits = { total: 0, billCount: 0 };
  const draftAdvances = { total: 0, billCount: 0 };
  let gstCollected = 0;
  for (const b of input.bills) {
    if (b.status === "CANCELLED" || !day(b.billDate) || day(b.billDate) > asOn) continue;
    const after = later.get(b.id) || [];
    const paidLater = after.reduce((s, p) => s + (towardBill(p.paymentType) ? num(p.amount) : p.paymentType === "REFUND" ? -num(p.amount) : 0), 0);
    const depositLater = after.reduce(
      (s, p) => s + (p.paymentType === "SECURITY_DEPOSIT" ? num(p.amount) : p.paymentType === "DEPOSIT_REFUND" ? -num(p.amount) : 0),
      0
    );
    // Same as Home's "Deposits held"; a part of the deposit kept towards the bill (deposit adjustment) is no longer owed.
    const held = round2(num(b.securityDepositHeld) - num(b.depositAdjustment) - depositLater);
    if (held > 0.005) {
      deposits.total += held;
      deposits.billCount += 1;
    }
    if (b.status === "DRAFT") {
      // Not a sale yet: money taken on it is the customer's until the bill is sent.
      const paid = round2(num(b.amountPaid) + num(b.advancePaid) + num(b.depositAdjustment) - paidLater);
      if (paid > 0.005) {
        draftAdvances.total += paid;
        draftAdvances.billCount += 1;
      }
      continue;
    }
    // Still to pay (+) or paid above the bill (−), today, plus what was paid after the date.
    const net = round2(num(b.balanceDue) - num(b.customerCredit) + paidLater);
    if (net > 0.005) {
      toCollect.total += net;
      toCollect.billCount += 1;
    } else if (net < -0.005) {
      customerExtra.total += -net;
      customerExtra.billCount += 1;
    }
    gstCollected += billGstParts(b).tax;
  }

  const tds = live.filter((p) => p.paymentType === "TDS" && day(p.paymentDate) <= asOn);

  const payables = computePayables(
    input.purchases.filter((p) => day(p.purchaseDate) <= asOn),
    input.vendorPayments.filter((p) => day(p.paymentDate) <= asOn)
  );
  const paidToVendorsAhead = sum(payables.vendors, (v) => Math.max(0, -v.balance));

  const inputCredit = sum(inputCreditLines(input.purchases, input.expenses, upTo), (l) => l.gst);
  const paidToGovernment = sum(gstPaidLines(input.expenses, upTo), (l) => l.amount);
  const gstBalance = round2(gstCollected - inputCredit - paidToGovernment);

  const have = {
    accounts,
    notInAnyAccount,
    cashAndBank,
    toCollect: { total: round2(toCollect.total), billCount: toCollect.billCount },
    tdsToClaim: { total: sum(tds, (p) => num(p.amount)), count: tds.length },
    paidToVendorsAhead,
    gstCredit: Math.max(0, round2(-gstBalance)),
    total: 0,
  };
  have.total = round2(have.cashAndBank + have.toCollect.total + have.tdsToClaim.total + have.paidToVendorsAhead + have.gstCredit);

  const owe = {
    vendors: { total: payables.totalOwed, vendorCount: payables.vendorsOwed },
    deposits: { total: round2(deposits.total), billCount: deposits.billCount },
    customerExtra: { total: round2(customerExtra.total), billCount: customerExtra.billCount },
    draftAdvances: { total: round2(draftAdvances.total), billCount: draftAdvances.billCount },
    gstToPay: Math.max(0, gstBalance),
    total: 0,
  };
  owe.total = round2(owe.vendors.total + owe.deposits.total + owe.customerExtra.total + owe.draftAdvances.total + owe.gstToPay);

  return {
    asOn,
    have,
    owe,
    gst: { collected: round2(gstCollected), inputCredit, paidToGovernment },
    ownerMoney: round2(have.total - owe.total),
  };
}

// ----------------------------------------------------------------------------
// TDS report
// ----------------------------------------------------------------------------

export interface TdsReport {
  period: ReportPeriod;
  /** The company chosen, or null for all companies together. */
  company: ReportCompanyRef | null;
  rows: Array<{
    id: string;
    date: string;
    customerName: string;
    billId: string | null;
    billNumber: string;
    companyName: string;
    reference: string;
    amount: number;
  }>;
  byCustomer: Array<{ key: string; customerName: string; count: number; amount: number }>;
  total: number;
  /** More than one company in the list: show the company column. */
  manyCompanies: boolean;
}

export function buildTdsReport(input: {
  payments: Payment[];
  period: ReportPeriod;
  billNumbers?: Record<string, string>;
  billCustomers?: Record<string, string>;
  /** Bill id → its company. A TDS entry on a bill belongs to the bill's company. */
  billCompanies?: Record<string, string>;
  companies?: CompanyInfo[];
  /** One company only; empty = all companies together. */
  companyId?: string | null;
}): TdsReport {
  const companyName = new Map((input.companies || []).map((c) => [c.id, c.displayName || c.name]));
  const companyId = input.companyId || null;
  const companyOf = (p: Payment) => (p.billId && input.billCompanies?.[p.billId]) || p.companyId;
  const tds = input.payments
    .filter((p) => !p.isReversed && p.paymentType === "TDS" && inPeriod(p.paymentDate, input.period))
    .filter((p) => !companyId || companyOf(p) === companyId)
    .map((p) => ({ p, customerName: (p.billId && input.billCustomers?.[p.billId]) || p.customerName || "Customer" }));
  const rows: TdsReport["rows"] = tds
    .map(({ p, customerName }) => ({
      id: p.id,
      date: day(p.paymentDate),
      customerName,
      billId: p.billId || null,
      billNumber: (p.billId && input.billNumbers?.[p.billId]) || "",
      companyName: companyName.get(companyOf(p)) || "",
      reference: p.referenceNumber || p.paymentNumber || "",
      amount: round2(num(p.amount)),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.billNumber.localeCompare(b.billNumber));

  // Per customer: by customer id when the payment has one, else by name.
  const byCustomerMap = new Map<string, { key: string; customerName: string; count: number; amount: number }>();
  for (const { p, customerName } of tds) {
    const key = p.customerId ? `id:${p.customerId}` : `name:${customerName.trim().toLowerCase()}`;
    const row = byCustomerMap.get(key) || { key, customerName, count: 0, amount: 0 };
    row.count += 1;
    row.amount += num(p.amount);
    byCustomerMap.set(key, row);
  }

  return {
    period: input.period,
    company: companyRef(input.companies, companyId),
    rows,
    byCustomer: [...byCustomerMap.values()]
      .map((r) => ({ ...r, amount: round2(r.amount) }))
      .sort((a, b) => b.amount - a.amount || a.customerName.localeCompare(b.customerName)),
    total: sum(rows, (r) => r.amount),
    manyCompanies: new Set(rows.map((r) => r.companyName)).size > 1,
  };
}
