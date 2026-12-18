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
import type { Expense, Purchase, VendorPayment } from "@/lib/types/modules";
import { isExpenseCategory, isPaidThrough } from "@/lib/books/expenseCategories";
import { computePayables, type Payables } from "@/lib/books/payables";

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
  vendorId: r.vendor_id,
  paidTo: r.paid_to,
  vendorGstin: r.vendor_gstin,
  reference: r.reference,
  notes: r.notes,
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
  reference: r.reference,
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** EXP-0001, VP-0001 ... the next free number for the table. */
async function nextNumber(exec: Exec, table: string, column: string, prefix: string): Promise<string> {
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
    const { data: pRow, error: pErr } = await exec.from("purchases").select("*").eq("id", purchaseId).maybeSingle();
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
    const state = computePayables((allPurchases || []).map(purchaseFromRow), (payRows || []).map(mapVendorPayment)).purchases[purchaseId];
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
      const expenseNumber = await nextNumber(exec, "expenses", "expense_number", "EXP");
      const { data, error } = await exec
        .from("expenses")
        .insert({ id: crypto.randomUUID(), expense_number: expenseNumber, created_by: input.createdBy || null, created_at: now(), ...fields })
        .select()
        .single();
      if (error) fail("saving the expense", error);
      return mapExpense(data);
    });
  },

  async updateExpense(id: string, input: ExpenseInput): Promise<Expense> {
    const fields = expenseFields(input);
    const { data, error } = await db().from("expenses").update(fields).eq("id", id).select().maybeSingle();
    if (error) fail("saving the expense", error);
    if (!data) throw new Error("That expense was not found.");
    return mapExpense(data);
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

  /** Purchases, payments made, and what we owe each vendor. */
  async getPayables(): Promise<{ purchases: Purchase[]; payments: VendorPayment[]; payables: Payables }> {
    const [{ data: pRows, error: pErr }, payments] = await Promise.all([db().from("purchases").select("*"), this.getVendorPayments()]);
    if (pErr) fail("fetching purchases", pErr);
    const purchases = (pRows || []).map(purchaseFromRow);
    return { purchases, payments, payables: computePayables(purchases, payments) };
  },
};

export default booksStore;
