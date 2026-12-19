// ============================================================================
// TAMILNADU SUPPLIERS - DATA ACCESS FOR THE NEW MENU MODULES
// Financial years, customer rates, vendors, purchases, stock entries, e-way bills
// and attachments. Uses the same backend switch as supabaseStore (DB_PROVIDER).
// ============================================================================

import crypto from "crypto";
import { friendlyDbError } from "./friendlyError";
import { getSupabaseAdminClient } from "./supabaseClient";
import { resolveDbProvider } from "./provider";
import { postgresExecutor } from "./postgresClient";
import type {
  Attachment,
  AttachmentEntityType,
  CustomerRate,
  EwayBill,
  FinancialYear,
  Purchase,
  PurchaseItem,
  ManualStockEntryType,
  StockEntry,
  StockEntryType,
  Vendor,
} from "@/lib/types/modules";
import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  MANUAL_STOCK_ENTRY_TYPES,
  STOCK_ENTRY_EFFECT,
  STOCK_ENTRY_LABEL,
} from "@/lib/types/modules";
import type { VendorPayment } from "@/lib/types/modules";
import { insertVendorPayment } from "./booksStore";
import { computePayables } from "@/lib/books/payables";
import { indiaToday } from "@/lib/utils/indiaDate";

type Exec = any;

function db(): Exec {
  return resolveDbProvider() === "postgres" ? postgresExecutor : getSupabaseAdminClient();
}

/** Real transaction on standalone PostgreSQL; sequential statements on Supabase (same as the main store). */
async function inTransaction<T>(fn: (exec: Exec) => Promise<T>): Promise<T> {
  if (resolveDbProvider() === "postgres") return postgresExecutor.transaction((tx) => fn(tx));
  return fn(getSupabaseAdminClient());
}

const now = () => new Date().toISOString();
const today = () => indiaToday();
const num = (v: any) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);
const round2 = (v: number) => Math.round(v * 100) / 100;
const text = (v: any): string | null => {
  const s = v === null || v === undefined ? "" : String(v).trim();
  return s ? s : null;
};
const isDate = (v: any) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function fail(context: string, error: any): never {
  throw new Error(friendlyDbError(context, error));
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------
const mapFy = (r: any): FinancialYear => ({
  id: r.id,
  label: r.label,
  startDate: r.start_date,
  endDate: r.end_date,
  isActive: Boolean(r.is_active),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapRate = (r: any): CustomerRate => ({
  id: r.id,
  customerId: r.customer_id,
  customerName: r.customer_name,
  productId: r.product_id,
  productName: r.product_name,
  rate: num(r.rate),
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapVendor = (r: any): Vendor => ({
  id: r.id,
  name: r.name,
  contactPerson: r.contact_person,
  mobile: r.mobile,
  email: r.email,
  gstin: r.gstin,
  address: r.address,
  supplies: r.supplies,
  notes: r.notes,
  isActive: r.is_active !== false,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapPurchase = (r: any): Purchase => ({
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

/** Damaged / missing entry types. Before migration 20261219_stock_fixes.sql the database only takes
 *  STOCK_IN / STOCK_OUT / PURCHASE, so these are then saved as STOCK_IN or STOCK_OUT with the real
 *  type in reference_type; mapStock reads both forms back the same way. */
const DAMAGE_MISSING_TYPES = new Set<string>(["REPAIRED", "FOUND", "SCRAP_DAMAGED", "WRITE_OFF_MISSING", "MARK_DAMAGED"]);
const savedAsOlderType = (r: { entry_type?: unknown; reference_type?: unknown }) =>
  DAMAGE_MISSING_TYPES.has(String(r.reference_type)) && (r.entry_type === "STOCK_IN" || r.entry_type === "STOCK_OUT");

const mapStock = (r: any): StockEntry => ({
  id: r.id,
  productId: r.product_id,
  productName: r.product_name,
  entryType: savedAsOlderType(r) ? r.reference_type : r.entry_type,
  quantity: num(r.quantity),
  stockBefore: num(r.stock_before),
  stockAfter: num(r.stock_after),
  referenceType: savedAsOlderType(r) ? null : r.reference_type,
  referenceId: r.reference_id,
  referenceLabel: r.reference_label,
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

const mapEway = (r: any): EwayBill => ({
  id: r.id,
  ewayBillNumber: r.eway_bill_number,
  ewayDate: r.eway_date,
  validUntil: r.valid_until,
  billId: r.bill_id,
  billNumber: r.bill_number,
  customerName: r.customer_name,
  documentValue: num(r.document_value),
  fromPlace: r.from_place,
  toPlace: r.to_place,
  distanceKm: r.distance_km === null || r.distance_km === undefined ? null : num(r.distance_km),
  vehicleNumber: r.vehicle_number,
  transporterName: r.transporter_name,
  transporterId: r.transporter_id,
  transportMode: r.transport_mode || "ROAD",
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const ATTACHMENT_META_COLUMNS =
  "id, entity_type, entity_id, entity_label, file_name, mime_type, size_bytes, caption, uploaded_by, created_at";

const mapAttachment = (r: any): Attachment => ({
  id: r.id,
  entityType: r.entity_type,
  entityId: r.entity_id,
  entityLabel: r.entity_label,
  fileName: r.file_name,
  mimeType: r.mime_type,
  sizeBytes: num(r.size_bytes),
  caption: r.caption,
  uploadedBy: r.uploaded_by,
  createdAt: r.created_at,
});

// ---------------------------------------------------------------------------
// Stock helper (shared by stock entries and purchases)
// ---------------------------------------------------------------------------
async function applyStockMovement(
  exec: Exec,
  input: {
    productId: string;
    entryType: StockEntryType;
    quantity: number;
    notes?: string | null;
    referenceType?: string | null;
    referenceId?: string | null;
    referenceLabel?: string | null;
    createdBy?: string | null;
  }
): Promise<StockEntry> {
  const qty = num(input.quantity);
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("Quantity must be a whole number, 1 or more.");

  let q = exec.from("products").select("*").eq("id", input.productId);
  if (typeof q.forUpdate === "function") q = q.forUpdate();
  const { data: product, error } = await q.maybeSingle();
  if (error) fail("reading the product", error);
  if (!product) throw new Error("Product not found.");

  const effect = STOCK_ENTRY_EFFECT[input.entryType];
  if (!effect) throw new Error("Choose what kind of stock entry this is.");
  const name = product.name;
  const owned = num(product.total_owned_quantity);
  const available = num(product.available_quantity);
  const damaged = num(product.damaged_quantity);
  const missing = num(product.missing_quantity);
  if (effect.available < 0 && qty > available) {
    throw new Error(
      `Only ${available} ${name} are in the godown (the rest are out on rent or damaged). You can remove at most ${available}.`
    );
  }
  if (effect.damaged < 0 && qty > damaged) {
    throw new Error(damaged === 0 ? `No ${name} are marked damaged.` : `Only ${damaged} ${name} are marked damaged. You can enter at most ${damaged}.`);
  }
  if (effect.missing < 0 && qty > missing) {
    throw new Error(missing === 0 ? `No ${name} are marked missing.` : `Only ${missing} ${name} are marked missing. You can enter at most ${missing}.`);
  }
  const ownedAfter = owned + effect.owned * qty;
  if (ownedAfter < 0) throw new Error(`Only ${owned} ${name} are owned. You can remove at most ${owned}.`);
  const availableAfter = available + effect.available * qty;
  const damagedAfter = damaged + effect.damaged * qty;
  const missingAfter = missing + effect.missing * qty;

  const { error: updError } = await exec
    .from("products")
    .update({
      total_owned_quantity: ownedAfter,
      available_quantity: availableAfter,
      damaged_quantity: damagedAfter,
      missing_quantity: missingAfter,
      updated_at: now(),
    })
    .eq("id", input.productId);
  if (updError) fail("updating product stock", updError);

  const row = {
    id: crypto.randomUUID(),
    product_id: input.productId,
    product_name: name,
    entry_type: input.entryType,
    quantity: qty,
    stock_before: owned,
    stock_after: ownedAfter,
    reference_type: input.referenceType || null,
    reference_id: input.referenceId || null,
    reference_label: input.referenceLabel || null,
    notes: text(input.notes),
    created_by: input.createdBy || null,
    created_at: now(),
  };
  const entry = await insertStockEntry(exec, row);

  // Same stock history that dispatch and returns write to.
  const changes = [
    `owned ${owned} → ${ownedAfter}`,
    `ready to rent ${available} → ${availableAfter}`,
    damagedAfter !== damaged ? `damaged ${damaged} → ${damagedAfter}` : "",
    missingAfter !== missing ? `missing ${missing} → ${missingAfter}` : "",
  ].filter(Boolean).join(", ");
  const { error: moveError } = await exec.from("inventory_movements").insert({
    product_id: input.productId,
    movement_type: input.entryType === "REPAIRED" ? "REPAIR_RESTORE" : "MANUAL_ADJUSTMENT",
    quantity_change: effect.available !== 0 ? effect.available * qty : effect.owned * qty,
    reference_type: "STOCK_ENTRY",
    reference_id: row.id,
    balance_after: availableAfter,
    notes:
      `${STOCK_ENTRY_LABEL[input.entryType]} ${qty}${input.referenceLabel ? ` (${input.referenceLabel})` : ""}` +
      `${input.createdBy ? ` by ${input.createdBy}` : ""}: ${changes}.${row.notes ? ` ${row.notes}` : ""}`,
  });
  if (moveError) fail("saving the stock history", moveError);
  return mapStock(entry);
}

/** Saves a stock_entries row. A damaged / missing type the database does not take yet (migration
 *  20261219_stock_fixes.sql not run) is saved in the older form instead; see savedAsOlderType. */
type StockEntryRow = Record<string, unknown> & { entry_type: StockEntryType };

async function insertStockEntry(exec: Exec, row: StockEntryRow): Promise<Record<string, unknown>> {
  type Refused = { dbError?: { code?: unknown; message?: unknown } } | null;
  const insert = async (e: Exec, r: StockEntryRow) => {
    const { data, error } = await e.from("stock_entries").insert(r).select().single();
    if (error) throw Object.assign(new Error("The stock entry was not saved."), { dbError: error });
    return data;
  };
  const insertNewType = async () => {
    try {
      // Inside a PostgreSQL transaction a refused insert must be undone to a savepoint before trying again.
      return exec.inTransaction && typeof exec.transaction === "function"
        ? await exec.transaction((sp: Exec) => insert(sp, row))
        : await insert(exec, row);
    } catch (err) {
      const dbError = (err as Refused)?.dbError;
      if (!dbError || String(dbError.code) !== "23514" || !/entry_type/.test(String(dbError.message || ""))) throw err;
      const olderType = STOCK_ENTRY_EFFECT[row.entry_type].available > 0 ? "STOCK_IN" : "STOCK_OUT";
      return insert(exec, { ...row, entry_type: olderType, reference_type: row.entry_type });
    }
  };
  try {
    return DAMAGE_MISSING_TYPES.has(row.entry_type) ? await insertNewType() : await insert(exec, row);
  } catch (err) {
    const dbError = (err as Refused)?.dbError;
    if (dbError) fail("saving the stock entry", dbError);
    throw err;
  }
}

// ===========================================================================
// STORE
// ===========================================================================
export const modulesStore = {
  // -------------------------------------------------------------------------
  // Financial years
  // -------------------------------------------------------------------------
  async getFinancialYears(): Promise<FinancialYear[]> {
    const { data, error } = await db().from("financial_years").select("*").order("start_date", { ascending: false });
    if (error) fail("fetching financial years", error);
    const years = (data || []).map(mapFy);
    const { data: bills, error: billError } = await db().from("bills").select("financial_year_id");
    if (billError) fail("counting bills per financial year", billError);
    const counts = new Map<string, number>();
    for (const b of bills || []) if (b.financial_year_id) counts.set(b.financial_year_id, (counts.get(b.financial_year_id) || 0) + 1);
    return years.map((y: FinancialYear) => ({ ...y, billCount: counts.get(y.id) || 0 }));
  },

  async createFinancialYear(input: { label?: string; startDate: string; endDate: string; makeActive?: boolean }): Promise<FinancialYear> {
    if (!isDate(input.startDate) || !isDate(input.endDate)) throw new Error("Enter both the start and end dates.");
    if (input.endDate <= input.startDate) throw new Error("The end date must be after the start date.");
    const label = text(input.label) || `${input.startDate.slice(0, 4)}-${input.endDate.slice(2, 4)}`;
    if (!/^[0-9A-Za-z-]{4,20}$/.test(label)) throw new Error("Use a short label like 2026-27 (letters, numbers and dashes only).");

    const existing = await this.getFinancialYears();
    if (existing.some((y) => y.label === label)) throw new Error(`Financial year ${label} already exists.`);
    if (existing.some((y) => input.startDate <= y.endDate && input.endDate >= y.startDate)) {
      throw new Error("These dates overlap another financial year.");
    }

    const id = crypto.randomUUID();
    const { data, error } = await db()
      .from("financial_years")
      .insert({ id, label, start_date: input.startDate, end_date: input.endDate, is_active: false, created_at: now(), updated_at: now() })
      .select()
      .single();
    if (error) fail("creating the financial year", error);
    if (input.makeActive) return this.activateFinancialYear(id);
    return mapFy(data);
  },

  async activateFinancialYear(id: string): Promise<FinancialYear> {
    return inTransaction(async (exec) => {
      const { data: target, error } = await exec.from("financial_years").select("*").eq("id", id).maybeSingle();
      if (error) fail("reading the financial year", error);
      if (!target) throw new Error("Financial year not found.");
      const { error: offError } = await exec
        .from("financial_years")
        .update({ is_active: false, updated_at: now() })
        .eq("is_active", true);
      if (offError) fail("switching financial years", offError);
      const { data: on, error: onError } = await exec
        .from("financial_years")
        .update({ is_active: true, updated_at: now() })
        .eq("id", id)
        .select()
        .single();
      if (onError) fail("activating the financial year", onError);
      return mapFy(on);
    });
  },

  /** Stop numbering by financial year (bills go back to the company's classic running number). */
  async deactivateFinancialYears(): Promise<void> {
    const { error } = await db().from("financial_years").update({ is_active: false, updated_at: now() }).eq("is_active", true);
    if (error) fail("switching off financial-year numbering", error);
  },

  async deleteFinancialYear(id: string): Promise<void> {
    const { data: used, error } = await db().from("bills").select("id").eq("financial_year_id", id).limit(1);
    if (error) fail("checking bills in this financial year", error);
    if ((used || []).length > 0) throw new Error("Bills are already numbered in this financial year, so it cannot be deleted.");
    const { error: delError } = await db().from("financial_years").delete().eq("id", id);
    if (delError) fail("deleting the financial year", delError);
  },

  // -------------------------------------------------------------------------
  // Regular customer rates
  // -------------------------------------------------------------------------
  async getCustomerRates(customerId?: string | null): Promise<CustomerRate[]> {
    let q = db().from("customer_rates").select("*");
    if (customerId) q = q.eq("customer_id", customerId);
    const { data, error } = await q.order("customer_name", { ascending: true });
    if (error) fail("fetching customer rates", error);
    return (data || []).map(mapRate);
  },

  /** Adds or updates the special rate of one product for one customer. */
  async saveCustomerRate(input: {
    customerId: string;
    customerName: string;
    productId: string;
    productName: string;
    rate: number;
    notes?: string | null;
    createdBy?: string | null;
  }): Promise<CustomerRate> {
    if (!input.customerId || !input.productId) throw new Error("Choose a customer and a product.");
    const rate = round2(num(input.rate));
    if (!(rate >= 0)) throw new Error("Enter a valid rate.");
    const exec = db();
    const { data: existing, error } = await exec
      .from("customer_rates")
      .select("id")
      .eq("customer_id", input.customerId)
      .eq("product_id", input.productId)
      .maybeSingle();
    if (error) fail("reading the customer rate", error);
    const fields = {
      customer_name: input.customerName,
      product_name: input.productName,
      rate,
      notes: text(input.notes),
      updated_at: now(),
    };
    const res = existing
      ? await exec.from("customer_rates").update(fields).eq("id", existing.id).select().single()
      : await exec
          .from("customer_rates")
          .insert({
            id: crypto.randomUUID(),
            customer_id: input.customerId,
            product_id: input.productId,
            created_by: input.createdBy || null,
            created_at: now(),
            ...fields,
          })
          .select()
          .single();
    if (res.error) fail("saving the customer rate", res.error);
    return mapRate(res.data);
  },

  async deleteCustomerRate(id: string): Promise<void> {
    const { error } = await db().from("customer_rates").delete().eq("id", id);
    if (error) fail("deleting the customer rate", error);
  },

  // -------------------------------------------------------------------------
  // Vendors
  // -------------------------------------------------------------------------
  async getVendors(): Promise<Vendor[]> {
    const { data, error } = await db().from("vendors").select("*").order("name", { ascending: true });
    if (error) fail("fetching vendors", error);
    return (data || []).map(mapVendor);
  },

  async saveVendor(input: Partial<Vendor> & { name?: string }, id?: string): Promise<Vendor> {
    // On an update only the fields actually sent are changed; a partial save never wipes the others.
    const sent = (key: keyof Vendor) => !id || input[key] !== undefined;
    const name = text(input.name);
    if (sent("name") && !name) throw new Error("Vendor name is required.");
    const gstin = text(input.gstin)?.toUpperCase() || null;
    if (gstin && gstin.length !== 15) throw new Error("GSTIN must be 15 characters.");
    const all: Record<string, unknown> = {
      name,
      contact_person: text(input.contactPerson),
      mobile: text(input.mobile),
      email: text(input.email),
      gstin,
      address: text(input.address),
      supplies: text(input.supplies),
      notes: text(input.notes),
      is_active: input.isActive !== false,
    };
    const keyOf: Record<string, keyof Vendor> = {
      name: "name",
      contact_person: "contactPerson",
      mobile: "mobile",
      email: "email",
      gstin: "gstin",
      address: "address",
      supplies: "supplies",
      notes: "notes",
      is_active: "isActive",
    };
    const fields: Record<string, unknown> = { updated_at: now() };
    for (const [col, value] of Object.entries(all)) if (sent(keyOf[col])) fields[col] = value;
    const res = id
      ? await db().from("vendors").update(fields).eq("id", id).select().single()
      : await db()
          .from("vendors")
          .insert({ id: crypto.randomUUID(), created_at: now(), ...fields })
          .select()
          .single();
    if (res.error) fail("saving the vendor", res.error);
    return mapVendor(res.data);
  },

  async deleteVendor(id: string): Promise<{ deleted: boolean; message: string }> {
    const { data: used, error } = await db().from("purchases").select("id").eq("vendor_id", id).limit(1);
    if (error) fail("checking purchases from this vendor", error);
    const { data: paidTo, error: paidError } = await db().from("vendor_payments").select("id").eq("vendor_id", id).limit(1);
    if (paidError) fail("checking payments to this vendor", paidError);
    if ((used || []).length > 0 || (paidTo || []).length > 0) {
      const { error: offError } = await db().from("vendors").update({ is_active: false, updated_at: now() }).eq("id", id);
      if (offError) fail("deactivating the vendor", offError);
      return { deleted: false, message: "This vendor has purchases or payments, so it was marked inactive instead of deleted." };
    }
    const { error: delError } = await db().from("vendors").delete().eq("id", id);
    if (delError) fail("deleting the vendor", delError);
    return { deleted: true, message: "Vendor deleted." };
  },

  // -------------------------------------------------------------------------
  // Purchases
  // -------------------------------------------------------------------------
  async getPurchases(): Promise<Purchase[]> {
    const { data, error } = await db().from("purchases").select("*").order("purchase_date", { ascending: false });
    if (error) fail("fetching purchases", error);
    const purchases = (data || []).map(mapPurchase);
    const { data: photos, error: photoError } = await db()
      .from("attachments")
      .select("entity_id")
      .eq("entity_type", "PURCHASE");
    if (photoError) fail("counting purchase photos", photoError);
    const counts = new Map<string, number>();
    for (const p of photos || []) counts.set(p.entity_id, (counts.get(p.entity_id) || 0) + 1);
    // Paid so far and still to pay, from the payments made to vendors.
    const { data: payRows, error: payError } = await db().from("vendor_payments").select("*");
    if (payError) fail("fetching payments made", payError);
    const payments: VendorPayment[] = (payRows || []).map((r: any) => ({
      id: r.id,
      paymentNumber: r.payment_number,
      vendorId: r.vendor_id,
      vendorName: r.vendor_name,
      purchaseId: r.purchase_id,
      paymentDate: r.payment_date,
      amount: num(r.amount),
      paidThrough: r.paid_through,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    const state = computePayables(purchases, payments).purchases;
    return purchases.map((p: Purchase) => ({
      ...p,
      photoCount: counts.get(p.id) || 0,
      amountPaid: state[p.id]?.paid ?? 0,
      balanceDue: state[p.id]?.balance ?? p.totalAmount,
      paymentStatus: state[p.id]?.status ?? "NOT_PAID",
    }));
  },

  async getPurchase(id: string): Promise<Purchase | null> {
    const { data, error } = await db().from("purchases").select("*").eq("id", id).maybeSingle();
    if (error) fail("fetching the purchase", error);
    return data ? mapPurchase(data) : null;
  },

  /** Records a purchase; when addToStock is set, every catalog item's quantity is added to stock. */
  async createPurchase(input: {
    vendorId?: string | null;
    vendorName: string;
    vendorGstin?: string | null;
    vendorInvoiceNumber?: string | null;
    purchaseDate?: string;
    items: PurchaseItem[];
    otherCharges?: number;
    addToStock?: boolean;
    notes?: string | null;
    createdBy?: string | null;
    /** Money paid to the vendor right now, recorded as a payment against this purchase. */
    paidNow?: { amount?: number | string | null; paidThrough?: string | null; reference?: string | null } | null;
  }): Promise<Purchase> {
    const vendorName = text(input.vendorName);
    if (!vendorName) throw new Error("Choose or enter the vendor.");
    const items: PurchaseItem[] = (Array.isArray(input.items) ? input.items : [])
      .map((it) => {
        const quantity = Math.max(0, num(it.quantity));
        const rate = Math.max(0, num(it.rate));
        return {
          productId: text(it.productId),
          itemName: text(it.itemName) || "",
          quantity,
          rate,
          gstRate: Math.max(0, num(it.gstRate)),
          amount: round2(quantity * rate),
        };
      })
      .filter((it) => it.itemName && it.quantity > 0);
    if (items.length === 0) throw new Error("Add at least one item with a quantity.");
    const purchaseDate = isDate(input.purchaseDate) ? (input.purchaseDate as string) : today();

    const subtotal = round2(items.reduce((s, it) => s + it.amount, 0));
    const gstAmount = round2(items.reduce((s, it) => s + (it.amount * it.gstRate) / 100, 0));
    const otherCharges = round2(Math.max(0, num(input.otherCharges)));
    const totalAmount = round2(subtotal + gstAmount + otherCharges);
    const addToStock = Boolean(input.addToStock) && items.some((it) => it.productId);
    const paidNowAmount = round2(Math.max(0, num(input.paidNow?.amount)));
    if (paidNowAmount > totalAmount + 0.005) throw new Error("The amount paid now is more than the purchase total.");

    return inTransaction(async (exec) => {
      const { data: numbers, error: numError } = await exec.from("purchases").select("purchase_number");
      if (numError) fail("numbering the purchase", numError);
      const used = new Set((numbers || []).map((r: any) => r.purchase_number));
      let next =
        (numbers || []).reduce((max: number, r: any) => {
          const m = /^PUR-(\d+)$/.exec(String(r.purchase_number || ""));
          return m ? Math.max(max, Number(m[1])) : max;
        }, 0) + 1;
      while (used.has(`PUR-${String(next).padStart(4, "0")}`)) next++;
      const purchaseNumber = `PUR-${String(next).padStart(4, "0")}`;

      const id = crypto.randomUUID();
      const { data, error } = await exec
        .from("purchases")
        .insert({
          id,
          purchase_number: purchaseNumber,
          vendor_id: text(input.vendorId),
          vendor_name: vendorName,
          vendor_gstin: text(input.vendorGstin)?.toUpperCase() || null,
          vendor_invoice_number: text(input.vendorInvoiceNumber),
          purchase_date: purchaseDate,
          items,
          subtotal,
          gst_amount: gstAmount,
          other_charges: otherCharges,
          total_amount: totalAmount,
          added_to_stock: addToStock,
          notes: text(input.notes),
          created_by: input.createdBy || null,
          created_at: now(),
          updated_at: now(),
        })
        .select()
        .single();
      if (error) fail("saving the purchase", error);

      if (paidNowAmount > 0) {
        await insertVendorPayment(exec, {
          purchaseId: id,
          amount: paidNowAmount,
          paymentDate: purchaseDate,
          paidThrough: input.paidNow?.paidThrough || "CASH",
          reference: input.paidNow?.reference || null,
          notes: `Paid when ${purchaseNumber} was entered`,
          createdBy: input.createdBy || null,
        });
      }

      if (addToStock) {
        for (const it of items) {
          if (!it.productId) continue;
          await applyStockMovement(exec, {
            productId: it.productId,
            entryType: "PURCHASE",
            quantity: it.quantity,
            notes: `Purchased from ${vendorName}${input.vendorInvoiceNumber ? ` (invoice ${input.vendorInvoiceNumber})` : ""}`,
            referenceType: "PURCHASE",
            referenceId: id,
            referenceLabel: purchaseNumber,
            createdBy: input.createdBy || null,
          });
        }
      }
      return mapPurchase(data);
    });
  },

  /** Only purchases that did not change stock can be deleted (their photos go with them). */
  async deletePurchase(id: string): Promise<void> {
    const purchase = await this.getPurchase(id);
    if (!purchase) throw new Error("Purchase not found.");
    if (purchase.addedToStock) {
      throw new Error("This purchase was added to stock, so it cannot be deleted. Use Stock Entry to remove stock if needed.");
    }
    const { data: paid, error: paidError } = await db().from("vendor_payments").select("id").eq("purchase_id", id).limit(1);
    if (paidError) fail("checking payments for this purchase", paidError);
    if ((paid || []).length > 0) {
      throw new Error("Money was paid against this purchase. Delete its payments in Payments made first.");
    }
    await inTransaction(async (exec) => {
      const { error: attError } = await exec.from("attachments").delete().eq("entity_type", "PURCHASE").eq("entity_id", id);
      if (attError) fail("deleting the purchase photos", attError);
      const { error } = await exec.from("purchases").delete().eq("id", id);
      if (error) fail("deleting the purchase", error);
    });
  },

  // -------------------------------------------------------------------------
  // Stock entries
  // -------------------------------------------------------------------------
  async getStockEntries(productId?: string | null): Promise<StockEntry[]> {
    let q = db().from("stock_entries").select("*");
    if (productId) q = q.eq("product_id", productId);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(500);
    if (error) fail("fetching stock entries", error);
    return (data || []).map(mapStock);
  },

  async createStockEntry(input: {
    productId: string;
    entryType: ManualStockEntryType;
    quantity: number;
    notes?: string | null;
    createdBy?: string | null;
  }): Promise<StockEntry> {
    if (!(MANUAL_STOCK_ENTRY_TYPES as readonly string[]).includes(input.entryType)) {
      throw new Error("Choose what kind of stock entry this is.");
    }
    if (input.entryType === "STOCK_OUT" && !text(input.notes)) throw new Error("Enter a reason for removing stock.");
    // Only these fields: a request cannot set purchase references on a manual entry.
    const { productId, entryType, quantity, notes, createdBy } = input;
    return inTransaction((exec) => applyStockMovement(exec, { productId, entryType, quantity, notes, createdBy }));
  },

  /**
   * Stock count: staff type how many good pieces are in the godown for many items at once.
   * The difference from what the system shows is saved as a normal Stock in / Stock out entry
   * (so the stock history stays right). All or nothing: one bad line saves none.
   */
  async saveStockCount(input: {
    counts: { productId: string; counted: number }[];
    createdBy?: string | null;
  }): Promise<{ changed: number; unchanged: number; added: number; removed: number }> {
    const counts = Array.isArray(input.counts) ? input.counts : [];
    if (counts.length === 0) throw new Error("Type a count for at least one item.");
    if (counts.length > 5000) throw new Error("Too many items at once. Save in smaller parts.");
    const seen = new Set<string>();
    for (const c of counts) {
      if (!c || typeof c.productId !== "string" || !c.productId) throw new Error("An item in the list is missing. Reload the page and try again.");
      if (seen.has(c.productId)) throw new Error("The same item is in the list twice. Reload the page and try again.");
      seen.add(c.productId);
      const n = typeof c.counted === "number" ? c.counted : Number(String(c.counted ?? "").trim() || NaN);
      if (!Number.isInteger(n) || n < 0) throw new Error("Counts must be whole numbers, 0 or more.");
    }
    return inTransaction(async (exec) => {
      let changed = 0, unchanged = 0, added = 0, removed = 0;
      for (const c of counts) {
        let q = exec.from("products").select("*").eq("id", c.productId);
        if (typeof q.forUpdate === "function") q = q.forUpdate();
        const { data: product, error } = await q.maybeSingle();
        if (error) fail("reading the product", error);
        if (!product) throw new Error("An item in the list was not found. Reload the page and try again.");
        const available = num(product.available_quantity);
        const counted = Number(c.counted);
        const diff = counted - available;
        if (diff === 0) {
          unchanged++;
          continue;
        }
        await applyStockMovement(exec, {
          productId: c.productId,
          entryType: diff > 0 ? "STOCK_IN" : "STOCK_OUT",
          quantity: Math.abs(diff),
          notes: `Stock count: ${counted} counted in the godown (system showed ${available})`,
          createdBy: input.createdBy || null,
        });
        changed++;
        if (diff > 0) added += diff;
        else removed += -diff;
      }
      return { changed, unchanged, added, removed };
    });
  },

  // -------------------------------------------------------------------------
  // E-way bills
  // -------------------------------------------------------------------------
  async getEwayBills(billId?: string | null): Promise<EwayBill[]> {
    let q = db().from("eway_bills").select("*");
    if (billId) q = q.eq("bill_id", billId);
    const { data, error } = await q.order("eway_date", { ascending: false });
    if (error) fail("fetching e-way bills", error);
    return (data || []).map(mapEway);
  },

  async saveEwayBill(input: Partial<EwayBill>, id?: string, createdBy?: string | null): Promise<EwayBill> {
    const ewayBillNumber = String(input.ewayBillNumber || "").replace(/\s+/g, "");
    if (!/^\d{12}$/.test(ewayBillNumber)) throw new Error("E-way bill number must be 12 digits.");
    if (!isDate(input.ewayDate)) throw new Error("Enter the e-way bill date.");
    if (input.validUntil && !isDate(input.validUntil)) throw new Error("Valid-until must be a date.");
    const mode = ["ROAD", "RAIL", "AIR", "SHIP"].includes(String(input.transportMode)) ? input.transportMode : "ROAD";
    const fields = {
      eway_bill_number: ewayBillNumber,
      eway_date: input.ewayDate,
      valid_until: input.validUntil || null,
      bill_id: text(input.billId),
      bill_number: text(input.billNumber),
      customer_name: text(input.customerName),
      document_value: round2(Math.max(0, num(input.documentValue))),
      from_place: text(input.fromPlace),
      to_place: text(input.toPlace),
      distance_km: input.distanceKm === null || input.distanceKm === undefined || (input.distanceKm as any) === "" ? null : Math.max(0, Math.round(num(input.distanceKm))),
      vehicle_number: text(input.vehicleNumber)?.toUpperCase().replace(/\s+/g, "") || null,
      transporter_name: text(input.transporterName),
      transporter_id: text(input.transporterId)?.toUpperCase() || null,
      transport_mode: mode,
      notes: text(input.notes),
      updated_at: now(),
    };
    const res = id
      ? await db().from("eway_bills").update(fields).eq("id", id).select().single()
      : await db()
          .from("eway_bills")
          .insert({ id: crypto.randomUUID(), created_by: createdBy || null, created_at: now(), ...fields })
          .select()
          .single();
    if (res.error) {
      if (String(res.error.code) === "23505" || /duplicate|unique/i.test(String(res.error.message))) {
        throw new Error(`E-way bill ${ewayBillNumber} is already entered.`);
      }
      fail("saving the e-way bill", res.error);
    }
    return mapEway(res.data);
  },

  async deleteEwayBill(id: string): Promise<void> {
    const { error } = await db().from("eway_bills").delete().eq("id", id);
    if (error) fail("deleting the e-way bill", error);
  },

  // -------------------------------------------------------------------------
  // Attachments
  // -------------------------------------------------------------------------
  async getAttachments(entityType: AttachmentEntityType, entityId?: string | null): Promise<Attachment[]> {
    let q = db().from("attachments").select(ATTACHMENT_META_COLUMNS).eq("entity_type", entityType);
    if (entityId) q = q.eq("entity_id", entityId);
    const { data, error } = await q.order("created_at", { ascending: false });
    if (error) fail("fetching attachments", error);
    return (data || []).map(mapAttachment);
  },

  async getAttachmentFile(id: string): Promise<{ meta: Attachment; data: Buffer } | null> {
    const { data, error } = await db().from("attachments").select("*").eq("id", id).maybeSingle();
    if (error) fail("fetching the attachment", error);
    if (!data) return null;
    return { meta: mapAttachment(data), data: Buffer.from(String(data.data_base64 || ""), "base64") };
  },

  async addAttachment(input: {
    entityType: AttachmentEntityType;
    entityId: string;
    entityLabel?: string | null;
    fileName: string;
    mimeType: string;
    bytes: Buffer;
    caption?: string | null;
    uploadedBy?: string | null;
  }): Promise<Attachment> {
    if (!["BILL", "PURCHASE", "EWAY_BILL"].includes(input.entityType)) throw new Error("Unknown attachment type.");
    if (!input.entityId) throw new Error("Missing record for the attachment.");
    const mime = String(input.mimeType || "").toLowerCase();
    if (!ALLOWED_ATTACHMENT_TYPES.includes(mime)) throw new Error("Only photos (JPG, PNG, WEBP, HEIC) and PDF files can be attached.");
    if (!input.bytes || input.bytes.length === 0) throw new Error("The file is empty.");
    if (input.bytes.length > MAX_ATTACHMENT_BYTES) throw new Error("Each file must be 5 MB or smaller.");
    const fileName = (text(input.fileName) || "file").replace(/[^\w.\- ()]/g, "_").slice(0, 200);

    const { data, error } = await db()
      .from("attachments")
      .insert({
        id: crypto.randomUUID(),
        entity_type: input.entityType,
        entity_id: input.entityId,
        entity_label: text(input.entityLabel),
        file_name: fileName,
        mime_type: mime,
        size_bytes: input.bytes.length,
        data_base64: input.bytes.toString("base64"),
        caption: text(input.caption),
        uploaded_by: input.uploadedBy || null,
        created_at: now(),
      })
      .select(ATTACHMENT_META_COLUMNS)
      .single();
    if (error) fail("saving the attachment", error);
    return mapAttachment(data);
  },

  async deleteAttachment(id: string): Promise<void> {
    const { error } = await db().from("attachments").delete().eq("id", id);
    if (error) fail("deleting the attachment", error);
  },
};

export default modulesStore;
