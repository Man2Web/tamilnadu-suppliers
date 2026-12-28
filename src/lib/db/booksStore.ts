// ============================================================================
// TAMILNADU SUPPLIERS - EXPENSES AND PAYMENTS MADE TO VENDORS
// Same backend switch as modulesStore (DB_PROVIDER). Tables from
// supabase/migrations/20261218_expenses_vendor_payments.sql.
// ============================================================================

import crypto from "crypto";
import { friendlyDbError } from "./friendlyError";
import { getSupabaseAdminClient } from "./supabaseClient";
import { resolveDbProvider } from "./provider";
import { postgresExecutor } from "./postgresClient";
import type { Payment } from "@/lib/types";
import type { Expense, MoneyAccount, MoneyEntry, MoneyEntryType, MoneyMethod, Purchase, VendorPayment } from "@/lib/types/modules";
import { isExpenseCategory, isPaidThrough } from "@/lib/books/expenseCategories";
import { computePayables, linkTypedVendors, vendorNameKey, type Payables } from "@/lib/books/payables";
import { ENTRY_TYPES, accountForMethod, balanceOf, buildLedger, isMoneyMethod, type LedgerLine } from "@/lib/books/banking";
import { mainCompany } from "@/lib/books/companies";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Exec = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function db(): Exec {
  return resolveDbProvider() === "postgres" ? postgresExecutor : getSupabaseAdminClient();
}

async function inTransaction<T>(fn: (exec: Exec) => Promise<T>): Promise<T> {
  if (resolveDbProvider() === "postgres") return postgresExecutor.transaction((tx: Exec) => fn(tx));
  return fn(getSupabaseAdminClient());
}

/**
 * Before the accounts change (a new account, a payment type moved, an account
 * switched off), pin every payment and spend to the account it sits in now, so
 * past money stays where it was instead of moving to (or vanishing from) an
 * account. Only rows not pinned yet are touched.
 */
async function pinMoneyToAccounts(exec: Exec): Promise<void> {
  const { data: accRows, error: accErr } = await exec.from("money_accounts").select("*");
  if (accErr) fail("reading the accounts", accErr);
  const accounts = (accRows || []).map(mapAccount);
  if (accounts.length === 0) return;
  const tables: Array<[string, string]> = [
    ["payments", "payment_method"],
    ["expenses", "paid_through"],
    ["vendor_payments", "paid_through"],
  ];
  for (const [table, methodCol] of tables) {
    const { data, error } = await exec.from(table).select(`id, ${methodCol}`).is("money_account_id", null);
    if (error) fail("reading money records", error);
    const byAccount = new Map<string, string[]>();
    for (const r of (data || []) as Row[]) {
      // TDS cut by a customer is not money that moved, so it never sits in an account
      if (String(r[methodCol] || "").toUpperCase() === "TDS") continue;
      const acc = accountForMethod(accounts, r[methodCol]);
      if (!acc) continue;
      byAccount.set(acc, [...(byAccount.get(acc) || []), String(r.id)]);
    }
    for (const [accId, ids] of byAccount) {
      for (let i = 0; i < ids.length; i += 500) {
        const { error: upErr } = await exec.from(table).update({ money_account_id: accId }).in("id", ids.slice(i, i + 500));
        if (upErr) fail("keeping past money in its account", upErr);
      }
    }
  }
}

const now = () => new Date().toISOString();
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const num = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const text = (v: unknown): string | null => {
  const s = v === null || v === undefined ? "" : String(v).trim();
  return s ? s : null;
};
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`));

function fail(context: string, error: unknown): never {
  throw new Error(friendlyDbError(context, error));
}

const inr = (n: number) => `₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Vendors for matching typed names (id, name, active). */
async function vendorList(exec: Exec): Promise<Array<{ id: string; name: string; gstin: string | null; isActive: boolean }>> {
  const { data, error } = await exec.from("vendors").select("id, name, gstin, is_active");
  if (error) fail("reading the vendor list", error);
  return (data || []).map((v: Row) => ({ id: v.id, name: v.name, gstin: v.gstin || null, isActive: v.is_active !== false }));
}

/**
 * The active vendor whose name matches a typed name (any case, extra spaces ignored), or null.
 * Used when a purchase or a payment is saved with a typed vendor name, so it is stored under that vendor.
 */
export async function matchVendorByName(exec: Exec, name?: string | null): Promise<{ id: string; name: string; gstin: string | null } | null> {
  const key = vendorNameKey(name);
  if (!key) return null;
  const found = (await vendorList(exec)).filter((v) => v.isActive && vendorNameKey(v.name) === key);
  return found.length === 1 ? { id: found[0].id, name: found[0].name, gstin: found[0].gstin } : null;
}

/**
 * The company an expense or purchase is saved for: the one chosen (it must be a company in the list),
 * or the main company (first switched-on company, oldest first) when none is chosen.
 */
export async function pickCompanyId(exec: Exec, value: unknown): Promise<string | null> {
  const { data, error } = await exec.from("companies").select("id, is_active, created_at");
  if (error) fail("reading the companies", error);
  const companies = ((data || []) as Row[]).map((r) => ({ id: String(r.id), isActive: r.is_active !== false, createdAt: r.created_at }));
  const wanted = text(value);
  if (wanted) {
    if (!companies.some((c) => c.id === wanted)) throw new Error("That company was not found. Choose the company again.");
    return wanted;
  }
  return mainCompany(companies)?.id || null;
}

/** A date from the form, or today. Dates far in the future are almost always a typing mistake. */
function pickDate(v: unknown, what: string): string {
  if (v === undefined || v === null || v === "") return todayInIndia();
  if (!isDate(v)) throw new Error(`Type a correct ${what} date.`);
  const limit = Date.parse(`${todayInIndia()}T00:00:00Z`) + 31 * 86_400_000;
  if (Date.parse(`${v}T00:00:00Z`) > limit) throw new Error(`The ${what} date is too far in the future. Check the date.`);
  return v;
}

const mapExpense = (r: Row): Expense => ({
  id: r.id,
  expenseNumber: r.expense_number,
  expenseDate: r.expense_date,
  category: r.category,
  amount: num(r.amount),
  gstAmount: num(r.gst_amount),
  paidThrough: r.paid_through,
  moneyAccountId: r.money_account_id || null,
  vendorId: r.vendor_id,
  paidTo: r.paid_to,
  vendorGstin: r.vendor_gstin,
  reference: r.reference,
  notes: r.notes,
  companyId: r.company_id || null,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapVendorPayment = (r: Row): VendorPayment => ({
  id: r.id,
  paymentNumber: r.payment_number,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  purchaseId: r.purchase_id,
  paymentDate: r.payment_date,
  amount: num(r.amount),
  paidThrough: r.paid_through,
  moneyAccountId: r.money_account_id || null,
  reference: r.reference,
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** EXP-0001, VP-0001 ... the next free number for the table. One at a time, so two saves never take the same number. */
async function nextNumber(exec: Exec, table: string, column: string, prefix: string): Promise<string> {
  if (typeof exec.lockName === "function") await exec.lockName(`${table}:number`);
  const { data, error } = await exec.from(table).select(column);
  if (error) fail(`numbering the ${table === "expenses" ? "expense" : "payment"}`, error);
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const used = new Set((data || []).map((r: Row) => String(r[column] || "")));
  let next =
    (data || []).reduce((max: number, r: Row) => {
      const m = pattern.exec(String(r[column] || ""));
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0) + 1;
  while (used.has(`${prefix}-${String(next).padStart(4, "0")}`)) next++;
  return `${prefix}-${String(next).padStart(4, "0")}`;
}

// Purchase rows are read here directly (not via modulesStore) to keep the two stores independent.
const purchaseFromRow = (r: Row): Purchase => ({
  id: r.id,
  purchaseNumber: r.purchase_number,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  vendorGstin: r.vendor_gstin,
  vendorInvoiceNumber: r.vendor_invoice_number,
  companyId: r.company_id || null,
  purchaseDate: r.purchase_date,
  items: Array.isArray(r.items) ? r.items : [],
  subtotal: num(r.subtotal),
  gstAmount: num(r.gst_amount),
  otherCharges: num(r.other_charges),
  totalAmount: num(r.total_amount),
  addedToStock: Boolean(r.added_to_stock),
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface VendorPaymentInput {
  vendorId?: string | null;
  vendorName?: string | null;
  purchaseId?: string | null;
  paymentDate?: string | null;
  amount: number | string;
  paidThrough?: string | null;
  reference?: string | null;
  notes?: string | null;
  createdBy?: string | null;
}

/**
 * Records a payment to a vendor inside the caller's transaction. Used by
 * "Record payment" and by Purchase Entry's "Paid now".
 */
export async function insertVendorPayment(exec: Exec, input: VendorPaymentInput): Promise<VendorPayment> {
  const amount = round2(num(input.amount));
  if (!(amount > 0)) throw new Error("Type the amount paid.");
  const paidThrough = input.paidThrough || "CASH";
  if (!isPaidThrough(paidThrough)) throw new Error("Choose how the money was paid.");
  const paymentDate = pickDate(input.paymentDate, "payment");

  let vendorId = text(input.vendorId);
  let vendorName = text(input.vendorName);
  const purchaseId = text(input.purchaseId);
  if (purchaseId) {
    // Locked while the balance is checked: two payments at the same moment can never pay it twice
    let purchaseQuery = exec.from("purchases").select("*").eq("id", purchaseId);
    if (typeof purchaseQuery.forUpdate === "function") purchaseQuery = purchaseQuery.forUpdate();
    const { data: pRow, error: pErr } = await purchaseQuery.maybeSingle();
    if (pErr) fail("finding the purchase", pErr);
    if (!pRow) throw new Error("That purchase was not found.");
    const purchase = purchaseFromRow(pRow);
    vendorId = purchase.vendorId || null;
    vendorName = purchase.vendorName;
    // Never pay more than is left on that purchase.
    const { data: payRows, error: payErr } = await exec.from("vendor_payments").select("*");
    if (payErr) fail("checking earlier payments", payErr);
    const { data: allPurchases, error: allErr } = await exec.from("purchases").select("*");
    if (allErr) fail("checking purchases", allErr);
    const vendors = await vendorList(exec);
    const state = computePayables(
      linkTypedVendors((allPurchases || []).map(purchaseFromRow), vendors),
      linkTypedVendors((payRows || []).map(mapVendorPayment), vendors)
    ).purchases[purchaseId];
    const left = state ? state.balance : purchase.totalAmount;
    if (amount > left + 0.005) {
      throw new Error(
        left <= 0.005
          ? `${purchase.purchaseNumber} is already fully paid.`
          : `Only ₹${left.toLocaleString("en-IN", { maximumFractionDigits: 2 })} is left to pay on ${purchase.purchaseNumber}.`
      );
    }
  } else if (vendorId) {
    const { data: vRow, error: vErr } = await exec.from("vendors").select("*").eq("id", vendorId).maybeSingle();
    if (vErr) fail("finding the vendor", vErr);
    if (!vRow) throw new Error("That vendor was not found.");
    vendorName = vRow.name;
  }
  if (!vendorId && vendorName) {
    // A typed name that is a vendor in the list is saved under that vendor, so it is not counted twice.
    const match = await matchVendorByName(exec, vendorName);
    if (match) {
      vendorId = match.id;
      vendorName = match.name;
    }
  }
  if (!vendorName) throw new Error("Choose the vendor you paid.");

  const paymentNumber = await nextNumber(exec, "vendor_payments", "payment_number", "VP");
  const { data, error } = await exec
    .from("vendor_payments")
    .insert({
      id: crypto.randomUUID(),
      payment_number: paymentNumber,
      vendor_id: vendorId,
      vendor_name: vendorName,
      purchase_id: purchaseId,
      payment_date: paymentDate,
      amount,
      paid_through: paidThrough,
      reference: text(input.reference),
      notes: text(input.notes),
      created_by: input.createdBy || null,
      created_at: now(),
      updated_at: now(),
    })
    .select()
    .single();
  if (error) fail("saving the payment", error);
  return mapVendorPayment(data);
}

export interface ExpenseInput {
  expenseDate?: string | null;
  category?: string | null;
  amount?: number | string | null;
  gstAmount?: number | string | null;
  paidThrough?: string | null;
  vendorId?: string | null;
  paidTo?: string | null;
  vendorGstin?: string | null;
  reference?: string | null;
  notes?: string | null;
  /** The company the money was spent for. Empty: the main company (new expense) or the company it has (change). */
  companyId?: string | null;
  createdBy?: string | null;
}

function expenseFields(input: ExpenseInput): Row {
  if (!isExpenseCategory(input.category)) throw new Error("Choose what the money was spent on.");
  const amount = round2(num(input.amount));
  if (!(amount > 0)) throw new Error("Type the amount spent.");
  const gstAmount = round2(Math.max(0, num(input.gstAmount)));
  if (gstAmount > amount) throw new Error("GST cannot be more than the total amount.");
  const paidThrough = input.paidThrough || "CASH";
  if (!isPaidThrough(paidThrough)) throw new Error("Choose how the money was paid.");
  const gstin = text(input.vendorGstin)?.toUpperCase() || null;
  if (gstin && gstin.length !== 15) throw new Error("GSTIN must be 15 characters.");
  return {
    expense_date: pickDate(input.expenseDate, "expense"),
    category: input.category,
    amount,
    gst_amount: gstAmount,
    paid_through: paidThrough,
    vendor_id: text(input.vendorId),
    paid_to: text(input.paidTo),
    vendor_gstin: gstin,
    reference: text(input.reference),
    notes: text(input.notes),
    updated_at: now(),
  };
}

const mapAccount = (r: Row): MoneyAccount => ({
  id: r.id,
  name: r.name,
  kind: r.kind === "BANK" ? "BANK" : "CASH",
  bankName: r.bank_name,
  accountLast4: r.account_last4,
  usedFor: (Array.isArray(r.used_for) ? r.used_for : typeof r.used_for === "string" ? JSON.parse(r.used_for) : []).filter(isMoneyMethod),
  openingBalance: num(r.opening_balance),
  openingDate: r.opening_date,
  isActive: r.is_active !== false,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapEntry = (r: Row): MoneyEntry => ({
  id: r.id,
  entryNumber: r.entry_number,
  entryType: r.entry_type,
  entryDate: r.entry_date,
  amount: num(r.amount),
  fromAccountId: r.from_account_id,
  toAccountId: r.to_account_id,
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface MoneyAccountInput {
  name?: string | null;
  kind?: string | null;
  bankName?: string | null;
  accountLast4?: string | null;
  usedFor?: string[] | null;
  openingBalance?: number | string | null;
  openingDate?: string | null;
  notes?: string | null;
}

export interface MoneyEntryInput {
  entryType?: string | null;
  entryDate?: string | null;
  amount?: number | string | null;
  fromAccountId?: string | null;
  toAccountId?: string | null;
  notes?: string | null;
  createdBy?: string | null;
}

export interface BankingData {
  accounts: MoneyAccount[];
  entries: MoneyEntry[];
  lines: LedgerLine[];
}

export const booksStore = {
  // -------------------------------------------------------------------------
  // Expenses
  // -------------------------------------------------------------------------
  async getExpenses(): Promise<Expense[]> {
    const { data, error } = await db().from("expenses").select("*").order("expense_date", { ascending: false });
    if (error) fail("fetching expenses", error);
    return (data || []).map(mapExpense).sort(
      (a: Expense, b: Expense) => b.expenseDate.localeCompare(a.expenseDate) || b.expenseNumber.localeCompare(a.expenseNumber)
    );
  },

  async createExpense(input: ExpenseInput): Promise<Expense> {
    const fields = expenseFields(input);
    return inTransaction(async (exec) => {
      const companyId = await pickCompanyId(exec, input.companyId);
      const expenseNumber = await nextNumber(exec, "expenses", "expense_number", "EXP");
      const { data, error } = await exec
        .from("expenses")
        .insert({
          id: crypto.randomUUID(),
          expense_number: expenseNumber,
          company_id: companyId,
          created_by: input.createdBy || null,
          created_at: now(),
          ...fields,
        })
        .select()
        .single();
      if (error) fail("saving the expense", error);
      return mapExpense(data);
    });
  },

  async updateExpense(id: string, input: ExpenseInput): Promise<Expense> {
    const fields = expenseFields(input);
    return inTransaction(async (exec) => {
      const { data: old, error: oldErr } = await exec.from("expenses").select("*").eq("id", id).maybeSingle();
      if (oldErr) fail("reading the expense", oldErr);
      if (!old) throw new Error("That expense was not found.");
      const update: Row = { ...fields };
      // A company sent with the change is checked; none sent keeps the expense's company (or gives it the main company).
      if (text(input.companyId) || !old.company_id) update.company_id = await pickCompanyId(exec, input.companyId);
      // Paid by changed (say Cash to UPI): the expense moves to the account that takes the new way of paying.
      if (old.paid_through !== fields.paid_through) {
        const { data: accRows, error: accErr } = await exec.from("money_accounts").select("*");
        if (accErr) fail("reading the accounts", accErr);
        update.money_account_id = accountForMethod((accRows || []).map(mapAccount), fields.paid_through);
      }
      const { data, error } = await exec.from("expenses").update(update).eq("id", id).select().maybeSingle();
      if (error) fail("saving the expense", error);
      if (!data) throw new Error("That expense was not found.");
      return mapExpense(data);
    });
  },

  async deleteExpense(id: string): Promise<void> {
    const { data, error } = await db().from("expenses").delete().eq("id", id).select();
    if (error) fail("deleting the expense", error);
    if (!data || data.length === 0) throw new Error("That expense was not found.");
  },

  // -------------------------------------------------------------------------
  // Payments made to vendors
  // -------------------------------------------------------------------------
  async getVendorPayments(): Promise<VendorPayment[]> {
    const { data, error } = await db().from("vendor_payments").select("*").order("payment_date", { ascending: false });
    if (error) fail("fetching payments made", error);
    return (data || []).map(mapVendorPayment).sort(
      (a: VendorPayment, b: VendorPayment) => b.paymentDate.localeCompare(a.paymentDate) || b.paymentNumber.localeCompare(a.paymentNumber)
    );
  },

  async createVendorPayment(input: VendorPaymentInput): Promise<VendorPayment> {
    return inTransaction((exec) => insertVendorPayment(exec, input));
  },

  async deleteVendorPayment(id: string): Promise<void> {
    const { data, error } = await db().from("vendor_payments").delete().eq("id", id).select();
    if (error) fail("deleting the payment", error);
    if (!data || data.length === 0) throw new Error("That payment was not found.");
  },

  // -------------------------------------------------------------------------
  // Cash and bank
  // -------------------------------------------------------------------------
  async getMoneyAccounts(): Promise<MoneyAccount[]> {
    const { data, error } = await db().from("money_accounts").select("*").order("created_at", { ascending: true });
    if (error) fail("fetching cash and bank accounts", error);
    return (data || []).map(mapAccount);
  },

  /** Adds or changes an account. A payment method belongs to one account only, so ticking it here takes it off the others. */
  async saveMoneyAccount(input: MoneyAccountInput, id?: string): Promise<MoneyAccount> {
    const name = text(input.name);
    if (!name) throw new Error("Type a name for the account, like Cash in hand or Indian Bank.");
    const kind = input.kind === "BANK" ? "BANK" : input.kind === "CASH" ? "CASH" : null;
    if (!kind) throw new Error("Choose Cash or Bank.");
    const last4 = text(input.accountLast4);
    if (last4 && !/^\d{4}$/.test(last4)) throw new Error("Type only the last 4 digits of the account number.");
    const usedFor = [...new Set((Array.isArray(input.usedFor) ? input.usedFor : []).filter(isMoneyMethod))] as MoneyMethod[];
    const opening = round2(num(input.openingBalance));
    const openingDate = input.openingDate ? pickDate(input.openingDate, "opening balance") : todayInIndia();

    return inTransaction(async (exec) => {
      // One at a time: the name check and the payment types look at every account
      if (typeof exec.lockName === "function") await exec.lockName("money_accounts");
      await pinMoneyToAccounts(exec);
      const { data: all, error: allErr } = await exec.from("money_accounts").select("*");
      if (allErr) fail("checking accounts", allErr);
      const self = id ? (all || []).map(mapAccount).find((a: MoneyAccount) => a.id === id) : null;
      if (id && !self) throw new Error("That account was not found.");
      if (self && !self.isActive && usedFor.length > 0) {
        throw new Error("This account is switched off, so it cannot take payments. Untick the payment types, or add a new account for them.");
      }
      const others = (all || []).map(mapAccount).filter((a: MoneyAccount) => a.id !== id);
      if (others.some((a: MoneyAccount) => a.isActive && a.name.trim().toLowerCase() === name.toLowerCase())) {
        throw new Error("There is already an account with this name.");
      }
      for (const other of others) {
        const keep = other.usedFor.filter((m) => !usedFor.includes(m));
        if (keep.length !== other.usedFor.length) {
          const { error } = await exec.from("money_accounts").update({ used_for: keep, updated_at: now() }).eq("id", other.id);
          if (error) fail("moving the payment type from the other account", error);
        }
      }
      const fields = {
        name,
        kind,
        bank_name: kind === "BANK" ? text(input.bankName) : null,
        account_last4: kind === "BANK" ? last4 : null,
        used_for: usedFor,
        opening_balance: opening,
        opening_date: openingDate,
        notes: text(input.notes),
        updated_at: now(),
      };
      const res = id
        ? await exec.from("money_accounts").update(fields).eq("id", id).select().maybeSingle()
        : await exec.from("money_accounts").insert({ id: crypto.randomUUID(), is_active: true, created_at: now(), ...fields }).select().single();
      if (res.error) fail("saving the account", res.error);
      if (!res.data) throw new Error("That account was not found.");
      return mapAccount(res.data);
    });
  },

  /**
   * Removes an account. One that was never used is deleted. One with entries in its book is only
   * switched off (its past entries stay), and only when no money is left in it: otherwise that money
   * would drop out of every total.
   */
  async removeMoneyAccount(id: string): Promise<{ deleted: boolean; message: string }> {
    await inTransaction((exec) => pinMoneyToAccounts(exec));
    const { accounts, entries, lines } = await this.getBankingData();
    const account = accounts.find((a) => a.id === id);
    if (!account) throw new Error("That account was not found.");
    let used = entries.some((e) => e.fromAccountId === id || e.toAccountId === id);
    for (const table of ["payments", "expenses", "vendor_payments"]) {
      if (used) break;
      const { data: pinned, error: pinErr } = await db().from(table).select("id").eq("money_account_id", id).limit(1);
      if (pinErr) fail("checking money records", pinErr);
      used = (pinned || []).length > 0;
    }
    if (used) {
      const balance = balanceOf(account, lines);
      if (balance > 0.005) {
        throw new Error(`${account.name} still has ${inr(balance)} in it. Move ${inr(balance)} to another account first, then remove it.`);
      }
      if (balance < -0.005) {
        throw new Error(`${account.name} is ${inr(balance)} below zero. Move ${inr(balance)} into it from another account first, then remove it.`);
      }
      const { error: offErr } = await db().from("money_accounts").update({ is_active: false, used_for: [], updated_at: now() }).eq("id", id);
      if (offErr) fail("switching off the account", offErr);
      return { deleted: false, message: `${account.name} is switched off. Its past entries stay in the books.` };
    }
    const { data, error: delErr } = await db().from("money_accounts").delete().eq("id", id).select();
    if (delErr) fail("deleting the account", delErr);
    if (!data || data.length === 0) throw new Error("That account was not found.");
    return { deleted: true, message: "Account deleted." };
  },

  async getMoneyEntries(): Promise<MoneyEntry[]> {
    const { data, error } = await db().from("money_entries").select("*").order("entry_date", { ascending: false });
    if (error) fail("fetching money entries", error);
    return (data || []).map(mapEntry);
  },

  async createMoneyEntry(input: MoneyEntryInput): Promise<MoneyEntry> {
    const type = ENTRY_TYPES.find((t) => t.key === input.entryType);
    if (!type) throw new Error("Choose what kind of entry this is.");
    const amount = round2(num(input.amount));
    if (!(amount > 0)) throw new Error("Type the amount.");
    const entryDate = pickDate(input.entryDate, "entry");
    const fromId = type.direction === "in" ? null : text(input.fromAccountId);
    const toId = type.direction === "out" ? null : text(input.toAccountId);
    if (type.direction !== "in" && !fromId) throw new Error("Choose the account the money goes out of.");
    if (type.direction !== "out" && !toId) throw new Error("Choose the account the money goes into.");
    if (fromId && toId && fromId === toId) throw new Error("Choose two different accounts.");

    return inTransaction(async (exec) => {
      const { data: accRows, error: accErr } = await exec.from("money_accounts").select("*");
      if (accErr) fail("checking accounts", accErr);
      const accounts = (accRows || []).map(mapAccount);
      // Money can still be moved out of a switched-off account (to empty it), never into one.
      for (const [accountId, side] of [[fromId, "from"], [toId, "to"]] as const) {
        if (!accountId) continue;
        const acc = accounts.find((a: MoneyAccount) => a.id === accountId);
        if (!acc) throw new Error("That account was not found.");
        if (side === "to" && !acc.isActive) throw new Error(`${acc.name} is switched off. Choose another account to put the money into.`);
      }
      const entryNumber = await nextNumber(exec, "money_entries", "entry_number", "ME");
      const { data, error } = await exec
        .from("money_entries")
        .insert({
          id: crypto.randomUUID(),
          entry_number: entryNumber,
          entry_type: type.key as MoneyEntryType,
          entry_date: entryDate,
          amount,
          from_account_id: fromId,
          to_account_id: toId,
          notes: text(input.notes),
          created_by: input.createdBy || null,
          created_at: now(),
          updated_at: now(),
        })
        .select()
        .single();
      if (error) fail("saving the entry", error);
      return mapEntry(data);
    });
  },

  async deleteMoneyEntry(id: string): Promise<void> {
    const { data, error } = await db().from("money_entries").delete().eq("id", id).select();
    if (error) fail("deleting the entry", error);
    if (!data || data.length === 0) throw new Error("That entry was not found.");
  },

  /** Customer payments with the bill's number, company and customer name (payment rows carry no number or name). */
  async getCustomerPayments(): Promise<{ payments: Payment[]; billNumbers: Record<string, string>; billCompanies: Record<string, string> }> {
    const [{ data: payRows, error: payErr }, { data: billRows, error: billErr }] = await Promise.all([
      db().from("payments").select("*"),
      db().from("bills").select("id, bill_number, customer_name, company_id"),
    ]);
    if (payErr) fail("fetching customer payments", payErr);
    if (billErr) fail("fetching bill numbers", billErr);
    const bills = new Map<string, Row>((billRows || []).map((b: Row) => [b.id, b]));
    const billNumbers: Record<string, string> = {};
    const billCompanies: Record<string, string> = {};
    for (const b of billRows || []) {
      billNumbers[b.id] = b.bill_number;
      if (b.company_id) billCompanies[b.id] = b.company_id;
    }
    const payments: Payment[] = (payRows || []).map((r: Row) => ({
      id: r.id,
      paymentNumber: r.payment_number,
      billId: r.bill_id,
      companyId: r.company_id,
      customerId: r.customer_id,
      customerName: r.customer_name || (r.bill_id ? bills.get(r.bill_id)?.customer_name : null) || "Customer",
      paymentType: r.payment_type,
      amount: num(r.amount),
      paymentDate: r.payment_date,
      paymentMethod: r.payment_method,
      referenceNumber: r.reference_number,
      notes: r.notes,
      isReversed: Boolean(r.is_reversed),
      moneyAccountId: r.money_account_id || null,
      createdAt: r.created_at,
    }));
    return { payments, billNumbers, billCompanies };
  },

  /** Everything the cash and bank books need, as ledger lines. */
  async getBankingData(): Promise<BankingData> {
    const [accounts, entries, customer, expenses, vendorPayments] = await Promise.all([
      this.getMoneyAccounts(),
      this.getMoneyEntries(),
      this.getCustomerPayments(),
      this.getExpenses(),
      this.getVendorPayments(),
    ]);
    const lines = buildLedger({
      accounts,
      payments: customer.payments,
      expenses,
      vendorPayments,
      entries,
      billNumbers: customer.billNumbers,
    });
    return { accounts, entries, lines };
  },

  /**
   * Purchases, payments made, and what we owe each vendor. Rows saved with a typed vendor name are
   * linked to the vendor of that name (see linkTypedVendors), so Home and Payments made count one vendor once.
   */
  async getPayables(): Promise<{ purchases: Purchase[]; payments: VendorPayment[]; payables: Payables }> {
    const [{ data: pRows, error: pErr }, paid, vendors] = await Promise.all([
      db().from("purchases").select("*"),
      this.getVendorPayments(),
      vendorList(db()),
    ]);
    if (pErr) fail("fetching purchases", pErr);
    const purchases = linkTypedVendors<Purchase>((pRows || []).map(purchaseFromRow), vendors);
    const payments = linkTypedVendors<VendorPayment>(paid, vendors);
    return { purchases, payments, payables: computePayables(purchases, payments) };
  },
};

export default booksStore;
