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
import { insertVendorPayment, matchVendorByName, pickCompanyId } from "./booksStore";
import { computePayables, linkTypedVendors } from "@/lib/books/payables";
import { indiaToday } from "@/lib/utils/indiaDate";
import { MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE } from "@/lib/inventory/productKey";
import { mapAuditLogToRow } from "./mappers";
import { REFLECT_FAILED_MESSAGE, patchRows, sameText } from "./reflectChanges";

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
  if (qty > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);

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

/** Purchase entry stock: one Purchase stock entry per stock-list item (when saving with "Add to stock", or later). */
async function addPurchaseItemsToStock(
  exec: Exec,
  purchase: Pick<Purchase, "id" | "purchaseNumber" | "vendorName" | "vendorInvoiceNumber" | "items">,
  createdBy: string | null
): Promise<void> {
  for (const it of purchase.items) {
    if (!it.productId) continue;
    await applyStockMovement(exec, {
      productId: it.productId,
      entryType: "PURCHASE",
      quantity: it.quantity,
      notes: `Purchased from ${purchase.vendorName}${purchase.vendorInvoiceNumber ? ` (invoice ${purchase.vendorInvoiceNumber})` : ""}`,
      referenceType: "PURCHASE",
      referenceId: purchase.id,
      referenceLabel: purchase.purchaseNumber,
      createdBy,
    });
  }
}

/**
 * After a vendor is renamed: puts the new name on the vendor's purchases and payments, and on expenses paid to
 * the vendor, where they still show the old name (a name typed differently on purpose is kept). Purchases and
 * payments saved with only a typed name that the vendor list counts under this vendor are renamed too, so they
 * stay under this vendor. GSTIN, amounts, dates and numbers are never touched. Call it inside the rename's
 * transaction. Returns how many of each changed.
 */
export async function putNewVendorNameOnRecords(
  exec: Exec,
  vendorId: string,
  oldName: string,
  newName: string,
  vendorsBefore: Array<{ id: string; name: string; isActive?: boolean }>,
  lock: boolean
): Promise<{ purchases: number; payments: number; expenses: number }> {
  const belongsHere = (row: any): boolean => {
    if (row.vendor_id) return String(row.vendor_id) === vendorId;
    const [linked] = linkTypedVendors([{ vendorId: null, vendorName: String(row.vendor_name ?? "") }], vendorsBefore);
    return linked.vendorId === vendorId;
  };
  const namePatch = (row: any) =>
    belongsHere(row) && sameText(row.vendor_name, oldName) && row.vendor_name !== newName ? { vendor_name: newName } : null;
  const purchases = await patchRows(exec, "purchases", "vendor_id, vendor_name", namePatch, { lock, action: "changing the vendor name on purchases" });
  const payments = await patchRows(exec, "vendor_payments", "vendor_id, vendor_name", namePatch, {
    lock,
    action: "changing the vendor name on payments",
  });
  const expenses = await patchRows(
    exec,
    "expenses",
    "paid_to",
    (row) => (sameText(row.paid_to, oldName) && row.paid_to !== newName ? { paid_to: newName } : null),
    { filter: { column: "vendor_id", value: vendorId }, lock, action: "changing the vendor name on expenses" }
  );
  return { purchases: purchases.length, payments: payments.length, expenses: expenses.length };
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

  /**
   * Adds a financial year. There is no "active" year: every bill is numbered in the year of its bill date
   * (missing years are added on their own when the first bill of that year is made).
   */
  async createFinancialYear(input: { label?: string; startDate: string; endDate: string }): Promise<FinancialYear> {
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
    return mapFy(data);
  },

  async deleteFinancialYear(id: string): Promise<void> {
    const { data: used, error } = await db().from("bills").select("id").eq("financial_year_id", id).limit(1);
    if (error) fail("checking bills in this financial year", error);
    if ((used || []).length > 0) throw new Error("Bills are already numbered in this financial year, so it cannot be deleted.");
    // With no years at all, bills would go back to one running number that never restarts.
    const { data: all, error: allError } = await db().from("financial_years").select("id");
    if (allError) fail("reading the financial years", allError);
    if ((all || []).filter((y: { id: string }) => y.id !== id).length === 0) {
      throw new Error("This is the only financial year, so it cannot be deleted. Bill numbers restart every 1 April.");
    }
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

  /**
   * Adds or changes a vendor. A changed name also goes on the vendor's old purchases, payments and expenses
   * (see below); `actor` is who made the change, for the history note.
   */
  async saveVendor(
    input: Partial<Vendor> & { name?: string },
    id?: string,
    actor?: { name?: string | null; role?: string | null }
  ): Promise<Vendor> {
    const actorName = actor?.name || null;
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
    if (!id || !sent("name")) {
      const res = id
        ? await db().from("vendors").update(fields).eq("id", id).select().single()
        : await db()
            .from("vendors")
            .insert({ id: crypto.randomUUID(), created_at: now(), ...fields })
            .select()
            .single();
      if (res.error) fail("saving the vendor", res.error);
      return mapVendor(res.data);
    }

    // A new name also goes on the vendor's old purchases, payments and expenses that still show the old name
    // (same transaction: all or nothing). The vendor's GSTIN on old purchases is never changed.
    return inTransaction(async (exec) => {
      const lock = resolveDbProvider() === "postgres";
      const { data: vendorRows, error: listError } = await exec.from("vendors").select("id, name, is_active");
      if (listError) fail("reading the vendors", listError);
      let beforeQuery = exec.from("vendors").select("*").eq("id", id);
      if (lock && typeof beforeQuery.forUpdate === "function") beforeQuery = beforeQuery.forUpdate();
      const { data: beforeRow, error: readError } = await beforeQuery.maybeSingle();
      if (readError) fail("reading the vendor", readError);
      if (!beforeRow) throw new Error("That vendor was not found.");
      const res = await exec.from("vendors").update(fields).eq("id", id).select().single();
      if (res.error) fail("saving the vendor", res.error);
      const saved = mapVendor(res.data);
      if (String(beforeRow.name ?? "") === String(saved.name ?? "")) return saved;

      let changed: { purchases: number; payments: number; expenses: number };
      try {
        const vendorsBefore = (Array.isArray(vendorRows) ? vendorRows : []).map((v: any) => ({
          id: String(v.id),
          name: String(v.name ?? ""),
          isActive: v.is_active !== false,
        }));
        changed = await putNewVendorNameOnRecords(exec, id, String(beforeRow.name ?? ""), saved.name, vendorsBefore, lock);
      } catch (err: any) {
        console.error(`[modulesStore] Putting vendor "${saved.name}" on old purchases failed:`, err?.message || err);
        throw new Error(REFLECT_FAILED_MESSAGE);
      }
      const parts = [
        `${changed.purchases} ${changed.purchases === 1 ? "purchase" : "purchases"}`,
        `${changed.payments} ${changed.payments === 1 ? "payment" : "payments"}`,
        ...(changed.expenses > 0 ? [`${changed.expenses} ${changed.expenses === 1 ? "expense" : "expenses"}`] : []),
      ];
      const where = parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(" and ");
      const label = `Vendor name changed: ${beforeRow.name} → ${saved.name}; updated on ${where} (GSTIN kept)`;
      const { error: noteError } = await exec.from("audit_logs").insert(
        mapAuditLogToRow({
          id: crypto.randomUUID(),
          entityType: "VENDOR" as any,
          entityId: saved.id,
          entityNumber: saved.name.slice(0, 100),
          action: "VENDOR_RENAMED",
          actionLabel: label.length > 255 ? `${label.slice(0, 254)}…` : label,
          actor: { id: "system", name: actorName || "System", username: actorName || "System", role: actor?.role || "SUPER_ADMIN" },
          details: {
            summary: label,
            previousValues: { name: beforeRow.name },
            newValues: { name: saved.name },
            purchasesChanged: changed.purchases,
            paymentsChanged: changed.payments,
            expensesChanged: changed.expenses,
          } as any,
          createdAt: now(),
        })
      );
      if (noteError) fail("recording the change in the history", noteError);
      return saved;
    });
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
    // A vendor typed by name counts as the vendor of that name in the list (same as Payments made).
    const { data: vendorRows, error: vendorError } = await db().from("vendors").select("id, name, is_active");
    if (vendorError) fail("reading the vendor list", vendorError);
    const vendors = (vendorRows || []).map((v: { id: string; name: string; is_active?: boolean | null }) => ({
      id: v.id,
      name: v.name,
      isActive: v.is_active !== false,
    }));
    const state = computePayables(linkTypedVendors(purchases, vendors), linkTypedVendors(payments, vendors)).purchases;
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
    /** The company the purchase is for; empty = the main company. */
    companyId?: string | null;
    purchaseDate?: string;
    items: PurchaseItem[];
    otherCharges?: number;
    addToStock?: boolean;
    notes?: string | null;
    createdBy?: string | null;
    /** Money paid to the vendor right now, recorded as a payment against this purchase. */
    paidNow?: { amount?: number | string | null; paidThrough?: string | null; reference?: string | null } | null;
  }): Promise<Purchase> {
    const typedVendorName = text(input.vendorName);
    if (!typedVendorName) throw new Error("Choose or enter the vendor.");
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
      const companyId = await pickCompanyId(exec, input.companyId);
      // A typed vendor name that is in the vendor list is saved under that vendor (so it is not counted twice).
      let vendorId = text(input.vendorId);
      let vendorName = typedVendorName;
      let vendorGstin = text(input.vendorGstin)?.toUpperCase() || null;
      if (!vendorId) {
        const match = await matchVendorByName(exec, typedVendorName);
        if (match) {
          vendorId = match.id;
          vendorName = match.name;
          vendorGstin = vendorGstin || match.gstin?.toUpperCase() || null;
        }
      }

      // One at a time, so two purchases saved at the same moment never take the same number
      if (typeof exec.lockName === "function") await exec.lockName("purchases:number");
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
          vendor_id: vendorId,
          vendor_name: vendorName,
          vendor_gstin: vendorGstin,
          vendor_invoice_number: text(input.vendorInvoiceNumber),
          company_id: companyId,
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
        await addPurchaseItemsToStock(exec, { ...mapPurchase(data), items }, input.createdBy || null);
      }
      return mapPurchase(data);
    });
  },

  /**
   * Corrects a purchase's vendor, vendor bill no., date and notes. Items and amounts are not changed
   * here (stock and payments depend on them): to fix those, undo add to stock, delete and enter again.
   * Payments made against this purchase move with it to the new vendor.
   */
  async updatePurchaseDetails(
    id: string,
    input: {
      vendorId?: string | null;
      vendorName?: string | null;
      vendorGstin?: string | null;
      vendorInvoiceNumber?: string | null;
      purchaseDate?: string | null;
      notes?: string | null;
      /** A company sent is checked; none sent keeps the purchase's company (or gives it the main company). */
      companyId?: string | null;
    }
  ): Promise<Purchase> {
    return inTransaction(async (exec) => {
      const { data: row, error } = await exec.from("purchases").select("*").eq("id", id).maybeSingle();
      if (error) fail("fetching the purchase", error);
      if (!row) throw new Error("Purchase not found.");
      const purchase = mapPurchase(row);

      let vendorId = text(input.vendorId);
      let vendorName = text(input.vendorName);
      let vendorGstin = text(input.vendorGstin)?.toUpperCase().replace(/\s+/g, "") || null;
      if (vendorGstin && vendorGstin.length !== 15) throw new Error("GSTIN must be 15 characters.");
      if (vendorId) {
        const { data: vRow, error: vError } = await exec.from("vendors").select("*").eq("id", vendorId).maybeSingle();
        if (vError) fail("finding the vendor", vError);
        if (!vRow) throw new Error("That vendor was not found.");
        vendorName = vRow.name;
        vendorGstin = vendorGstin || text(vRow.gstin)?.toUpperCase() || null;
      } else if (vendorName) {
        const match = await matchVendorByName(exec, vendorName);
        if (match) {
          vendorId = match.id;
          vendorName = match.name;
          vendorGstin = vendorGstin || match.gstin?.toUpperCase() || null;
        }
      }
      if (!vendorName) throw new Error("Choose or enter the vendor.");
      if (input.purchaseDate !== undefined && input.purchaseDate !== null && input.purchaseDate !== "" && !isDate(input.purchaseDate)) {
        throw new Error("Type a correct purchase date.");
      }
      const purchaseDate = isDate(input.purchaseDate) ? (input.purchaseDate as string) : purchase.purchaseDate;
      const companyId = text(input.companyId) || !row.company_id ? await pickCompanyId(exec, input.companyId) : row.company_id;

      const { data: saved, error: saveError } = await exec
        .from("purchases")
        .update({
          vendor_id: vendorId,
          vendor_name: vendorName,
          vendor_gstin: vendorGstin,
          vendor_invoice_number: text(input.vendorInvoiceNumber),
          company_id: companyId,
          purchase_date: purchaseDate,
          notes: text(input.notes),
          updated_at: now(),
        })
        .eq("id", id)
        .select()
        .single();
      if (saveError) fail("saving the purchase", saveError);

      if (vendorId !== (purchase.vendorId || null) || vendorName !== purchase.vendorName) {
        const { error: payError } = await exec
          .from("vendor_payments")
          .update({ vendor_id: vendorId, vendor_name: vendorName, updated_at: now() })
          .eq("purchase_id", id);
        if (payError) fail("moving this purchase's payments to the vendor", payError);
      }
      return mapPurchase(saved);
    });
  },

  /** Adds a purchase saved without "Add to stock" to stock now (same Purchase stock entries as when saving). */
  async addPurchaseToStock(id: string, createdBy?: string | null): Promise<Purchase> {
    return inTransaction(async (exec) => {
      let q = exec.from("purchases").select("*").eq("id", id);
      if (typeof q.forUpdate === "function") q = q.forUpdate();
      const { data: row, error } = await q.maybeSingle();
      if (error) fail("fetching the purchase", error);
      if (!row) throw new Error("Purchase not found.");
      const purchase = mapPurchase(row);
      if (purchase.addedToStock) throw new Error(`${purchase.purchaseNumber} is already added to stock.`);
      if (!purchase.items.some((it) => it.productId)) {
        throw new Error("None of the items in this purchase are from the stock list, so there is nothing to add to stock.");
      }
      await addPurchaseItemsToStock(exec, purchase, createdBy || null);
      const { data: saved, error: saveError } = await exec
        .from("purchases")
        .update({ added_to_stock: true, updated_at: now() })
        .eq("id", id)
        .select()
        .single();
      if (saveError) fail("saving the purchase", saveError);
      return mapPurchase(saved);
    });
  },

  /**
   * Takes a purchase back out of stock (a Stock out entry for each item, so the stock history shows
   * both). Only when all those pieces are still in the godown. After this the purchase can be deleted.
   */
  async undoPurchaseStock(id: string, createdBy?: string | null): Promise<Purchase> {
    return inTransaction(async (exec) => {
      let q = exec.from("purchases").select("*").eq("id", id);
      if (typeof q.forUpdate === "function") q = q.forUpdate();
      const { data: row, error } = await q.maybeSingle();
      if (error) fail("fetching the purchase", error);
      if (!row) throw new Error("Purchase not found.");
      const purchase = mapPurchase(row);
      if (!purchase.addedToStock) throw new Error(`${purchase.purchaseNumber} is not added to stock.`);

      // Pieces per item (the same item on two lines is added up).
      const lines = new Map<string, { productId: string; itemName: string; quantity: number }>();
      for (const it of purchase.items) {
        if (!it.productId || !(num(it.quantity) > 0)) continue;
        const line = lines.get(it.productId) || { productId: it.productId, itemName: it.itemName, quantity: 0 };
        line.quantity += num(it.quantity);
        lines.set(it.productId, line);
      }
      // Check every item first, so nothing changes when one of them cannot be taken out.
      for (const line of lines.values()) {
        const { data: product, error: pError } = await exec.from("products").select("*").eq("id", line.productId).maybeSingle();
        if (pError) fail("reading the product", pError);
        if (!product) throw new Error(`${line.itemName} is no longer in the stock list, so this purchase cannot be taken out of stock.`);
        const inGodown = num(product.available_quantity);
        if (inGodown < line.quantity) {
          throw new Error(
            `This purchase added ${line.quantity} ${product.name}, but only ${inGodown} are in the godown now (the rest are out on rent or damaged). ` +
              `You can undo it when all ${line.quantity} are back in the godown.`
          );
        }
      }
      for (const line of lines.values()) {
        await applyStockMovement(exec, {
          productId: line.productId,
          entryType: "STOCK_OUT",
          quantity: line.quantity,
          notes: `Undo add to stock of ${purchase.purchaseNumber} (from ${purchase.vendorName})`,
          referenceType: "PURCHASE",
          referenceId: purchase.id,
          referenceLabel: purchase.purchaseNumber,
          createdBy: createdBy || null,
        });
      }
      const { data: saved, error: saveError } = await exec
        .from("purchases")
        .update({ added_to_stock: false, updated_at: now() })
        .eq("id", id)
        .select()
        .single();
      if (saveError) fail("saving the purchase", saveError);
      return mapPurchase(saved);
    });
  },

  /** Only purchases that are not in stock can be deleted (their photos go with them). */
  async deletePurchase(id: string): Promise<void> {
    await inTransaction(async (exec) => {
      // Locked while it is checked: it may be added to stock or paid at the same moment
      let query = exec.from("purchases").select("id, added_to_stock").eq("id", id);
      if (typeof query.forUpdate === "function") query = query.forUpdate();
      const { data: purchase, error: findError } = await query.maybeSingle();
      if (findError) fail("finding the purchase", findError);
      if (!purchase) throw new Error("Purchase not found.");
      if (purchase.added_to_stock) {
        throw new Error('This purchase is added to stock. Press "Undo add to stock" first, then delete it.');
      }
      const { data: paid, error: paidError } = await exec.from("vendor_payments").select("id").eq("purchase_id", id).limit(1);
      if (paidError) fail("checking payments for this purchase", paidError);
      if ((paid || []).length > 0) {
        throw new Error("Money was paid against this purchase. Delete its payments in Payments made first.");
      }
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
    if (num(input.quantity) > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);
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
      if (n > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);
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
