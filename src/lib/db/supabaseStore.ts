// ============================================================================
// TAMILNADU SUPPLIERS - SUPABASE DATA ACCESS SERVICE LAYER
// Supabase PostgreSQL is the SINGLE SOURCE OF TRUTH for all application data
// ============================================================================

import { cleanExtraCharges, extraChargesTotal } from "../extraCharges";
import { allocateRecordedReturns, applyRecordedReturnsToLines, chargesFromIncidents, type ReturnCounts } from "../billReturns";
import bcrypt from "bcryptjs";
import { friendlyDbError } from "./friendlyError";
import crypto from "crypto";
import { getSupabaseAdminClient } from "./supabaseClient";
import { resolveDbProvider } from "./provider";
import { postgresExecutor, PostgresExecutor } from "./postgresClient";
import {
  mapCompanyFromRow,
  mapCompanyToRow,
  mapCategoryFromRow,
  mapCategoryToRow,
  mapProductFromRow,
  mapProductToRow,
  mapCustomerFromRow,
  mapCustomerToRow,
  mapQuotationFromRow,
  mapQuotationToRow,
  mapBillFromRow,
  mapBillToRow,
  computeBillOperationalStatus,
  mapPaymentFromRow,
  mapPaymentToRow,
  mapGatePassFromRow,
  mapGatePassToRow,
  mapGatePassItemFromRow,
  mapReturnRecordFromRow,
  mapReturnRecordToRow,
  mapUserFromRow,
  mapUserToRow,
  mapSessionFromRow,
  mapSessionToRow,
  mapAuditLogFromRow,
  mapAuditLogToRow,
  mapNotificationFromRow,
  mapNotificationToRow,
  mapQuotationItemFromRow,
  mapBillItemFromRow,
} from "./mappers";
import {
  Company,
  Category,
  Product,
  Customer,
  Quotation,
  QuotationBranch,
  Bill,
  BillBranch,
  Payment,
  GatePass,
  GatePassItem,
  ReturnRecord,
  User,
  UserSession,
  AuditLog,
  ActivityNotification,
  BillItem,
  DocumentLine,
  QuotationItem,
  BillAmendment,
  DamageMissingIncident,
  IncidentChargeStatus,
} from "../types";
import {
  calculateDocumentFinancials,
  calculateRentalDays,
  getRentalDateError,
  calculateOverdueDetails,
  calculateFinalSettlement,
  billTaxRatePercent,
  numberToIndianWords,
  round2,
  isInterStateSupply,
} from "../calculations/financial";
import {
  SUPER_ADMIN_PERMISSIONS,
  ADMIN_PRESET_PERMISSIONS,
  BILLING_PRESET_PERMISSIONS,
  checkUserPermission,
} from "../types/permissions";
import { indiaToday, indiaDateIn } from "@/lib/utils/indiaDate";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function toValidUuid(val?: string | null): string {
  if (val && UUID_REGEX.test(String(val).trim())) {
    return String(val).trim();
  }
  return crypto.randomUUID();
}

export class SupabaseStore {
  private executorOverride?: PostgresExecutor | any;

  constructor(executorOverride?: PostgresExecutor | any) {
    this.executorOverride = executorOverride;
  }

  private get supabase(): any {
    if (this.executorOverride) {
      return this.executorOverride;
    }
    if (resolveDbProvider() === "postgres") {
      return postgresExecutor;
    }
    return getSupabaseAdminClient();
  }

  /**
   * Executes an application workflow within a transaction boundary if supported by the active provider.
   *
   * Provider Behavior:
   * - PostgreSQL (DB_PROVIDER='postgres'):
   *   Checks out a dedicated PoolClient, issues BEGIN, and runs the callback with a transaction-scoped
   *   store instance where every query executes on that single client. Commits on success, rolls back
   *   on error, and releases the client in finally. Supports nested savepoints if called recursively.
   *
   * - Supabase (DB_PROVIDER='supabase' or unset):
   *   EXPLICIT LIMITATION: Supabase PostgREST does NOT support multi-table cross-request transactions.
   *   The callback executes sequentially against PostgREST. If an error occurs halfway through,
   *   prior writes remain committed. True cross-table atomicity on Supabase requires custom PostgreSQL RPC.
   */
  async withTransaction<T>(
    callback: (txStore: SupabaseStore) => Promise<T>
  ): Promise<T> {
    if (this.executorOverride && typeof (this.executorOverride as any).transaction === "function") {
      return (this.executorOverride as any).transaction(async (nestedTx: PostgresExecutor) => {
        const nestedStore = Object.create(this);
        nestedStore.executorOverride = nestedTx;
        return callback(nestedStore);
      });
    }

    if (resolveDbProvider() === "postgres") {
      return postgresExecutor.transaction(async (tx) => {
        const txStore = Object.create(this);
        txStore.executorOverride = tx;
        return callback(txStore);
      });
    }

    // Supabase fallback: sequential execution (preserving existing production behavior)
    return callback(this);
  }

  /**
   * Receipt / return numbers that run in order each day and never repeat:
   * RCPT-261219-001, RCPT-261219-002, ... (the date is India's date).
   */
  private async nextDailyNumber(table: "payments" | "returns", column: string, code: string): Promise<string> {
    const day = indiaToday().replace(/-/g, "").slice(2); // 261219
    const prefix = `${code}-${day}-`;
    const { data } = await this.supabase.from(table).select(column).ilike(column, `${prefix}%`);
    let next = 1;
    for (const row of (Array.isArray(data) ? data : []) as any[]) {
      const n = Number(String(row[column] || "").slice(prefix.length));
      if (Number.isFinite(n) && n >= next) next = n + 1;
    }
    return `${prefix}${String(next).padStart(3, "0")}`;
  }

  resolveActor(actorOrId?: any): { id: string; name: string; role: string; username?: string } {
    if (!actorOrId) return { id: "system", name: "System Administrator", role: "SUPER_ADMIN" };
    if (typeof actorOrId === "object") {
      return {
        id: actorOrId.id || actorOrId.userId || "system",
        name: actorOrId.name || actorOrId.username || "System",
        role: actorOrId.role || "SUPER_ADMIN",
        username: actorOrId.username,
      };
    }
    return { id: String(actorOrId), name: "User", role: "SUPER_ADMIN" };
  }

  validateRolePermission(role: string, requiredPermission: string): boolean {
    if (role === "SUPER_ADMIN") return true;
    if (role === "ADMIN") return ADMIN_PRESET_PERMISSIONS.includes(requiredPermission as any);
    if (role === "BILLING") return BILLING_PRESET_PERMISSIONS.includes(requiredPermission as any);
    return false;
  }


  // ==========================================================================
  // COMPANIES
  // ==========================================================================
  async getCompanies(): Promise<Company[]> {
    const { data, error } = await this.supabase
      .from("companies")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw new Error(friendlyDbError("fetching companies", error));
    return (data || []).map(mapCompanyFromRow);
  }

  async getCompany(id: string, options?: { forUpdate?: boolean }): Promise<Company | undefined> {
    let query = this.supabase
      .from("companies")
      .select("*")
      .eq("id", id);
    if (options?.forUpdate && typeof (query as any).forUpdate === "function") {
      query = (query as any).forUpdate();
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching company", error));
    return data ? mapCompanyFromRow(data) : undefined;
  }

  async createCompany(data: any, actorRole?: string): Promise<Company> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can create issuing companies.");
    }

    const id = data.id || crypto.randomUUID();
    const prefixes = await this.checkNewCompanyPrefixes(data);

    // Address and bank details are left empty when not given: never put made-up details on a bill.
    const newCompany: Company = {
      ...data,
      id,
      address: String(data.address ?? "").trim(),
      bankName: String(data.bankName ?? "").trim(),
      bankAccountNo: String(data.bankAccountNo ?? "").trim(),
      bankIfsc: String(data.bankIfsc ?? "").trim(),
      bankBranch: String(data.bankBranch ?? "").trim(),
      ...prefixes,
      nextInvoiceNo: Number(data.nextInvoiceNo || 1),
      nextQuotationNo: Number(data.nextQuotationNo || 1),
      nextGatePassNo: Number(data.nextGatePassNo || 1),
      isActive: data.isActive !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapCompanyToRow(newCompany);
    const { data: inserted, error } = await this.supabase
      .from("companies")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating company", error));
    return mapCompanyFromRow(inserted);
  }

  /**
   * A new company needs its own invoice, quotation and gate pass prefixes: blank prefixes, a prefix used twice,
   * or a prefix another company already uses would give two companies the same bill numbers.
   */
  private async checkNewCompanyPrefixes(data: {
    invoicePrefix?: unknown;
    quotationPrefix?: unknown;
    gatePassPrefix?: unknown;
  }): Promise<{ invoicePrefix: string; quotationPrefix: string; gatePassPrefix: string }> {
    const prefixes = {
      invoicePrefix: String(data.invoicePrefix ?? "").trim(),
      quotationPrefix: String(data.quotationPrefix ?? "").trim(),
      gatePassPrefix: String(data.gatePassPrefix ?? "").trim(),
    };
    const values = Object.values(prefixes);
    if (values.some((p) => !p)) {
      throw new Error("Please fill in all three number prefixes (invoice, quotation and gate pass).");
    }
    if (new Set(values.map((p) => p.toUpperCase())).size < values.length) {
      throw new Error("The invoice, quotation and gate pass prefixes must all be different.");
    }

    const { data: rows, error } = await this.supabase
      .from("companies")
      .select("invoice_prefix, quotation_prefix, gate_pass_prefix");
    if (error) throw new Error(friendlyDbError("checking company prefixes", error));
    const used = new Set<string>();
    for (const row of rows || []) {
      for (const p of [row.invoice_prefix, row.quotation_prefix, row.gate_pass_prefix]) {
        if (p) used.add(String(p).trim().toUpperCase());
      }
    }
    const taken = values.find((p) => used.has(p.toUpperCase()));
    if (taken) {
      throw new Error(`The prefix "${taken}" is already used by another company. Please choose a different one.`);
    }
    return prefixes;
  }

  async updateCompany(id: string, updates: Partial<Company>, actorRole?: string): Promise<Company> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can update issuing companies.");
    }

    const row = mapCompanyToRow({ ...updates, updatedAt: new Date().toISOString() });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("companies")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating company", error));
    return mapCompanyFromRow(updated);
  }

  async deleteCompany(id: string, actorRole?: string): Promise<{ success: boolean; message: string }> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can delete issuing companies.");
    }

    // The database removes a company's bills, quotations, payments, gate passes and returns together with it
    // (ON DELETE CASCADE), so a company that has any of them must never be deleted.
    if (await this.companyHasRecords(id)) {
      throw new Error("This company has bills, quotations or payments, so it cannot be deleted. Switch it off instead.");
    }

    const { error } = await this.supabase.from("companies").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting company", error));
    return { success: true, message: "Company deleted successfully." };
  }

  /** True when any bill, quotation, payment, gate pass or return belongs to the company. */
  private async companyHasRecords(companyId: string): Promise<boolean> {
    for (const table of ["bills", "quotations", "payments", "gate_passes", "returns"]) {
      const { data, error } = await this.supabase.from(table).select("id").eq("company_id", companyId).limit(1);
      if (error) throw new Error(friendlyDbError("checking the company's records", error));
      if (Array.isArray(data) && data.length > 0) return true;
    }
    return false;
  }

  async activateCompany(id: string, actorRole?: string): Promise<Company> {
    return this.updateCompany(id, { isActive: true }, actorRole);
  }

  async deactivateCompany(id: string, actorRole?: string): Promise<Company> {
    return this.updateCompany(id, { isActive: false }, actorRole);
  }

  // ==========================================================================
  // FINANCIAL YEARS (bill numbering restarts every financial year)
  // ==========================================================================
  /** The financial year bills are numbered in, or null when none is active (classic numbering). */
  async getActiveFinancialYear(): Promise<{ id: string; label: string; startDate: string; endDate: string } | null> {
    const { data, error } = await this.supabase
      .from("financial_years")
      .select("*")
      .eq("is_active", true)
      .maybeSingle();
    if (error) {
      // Before the 20261208 migration is applied the table does not exist: keep classic numbering.
      if (String(error.code) === "42P01" || /financial_years/.test(String(error.message || ""))) {
        console.warn("[financial-years] table missing; using classic bill numbering. Apply migration 20261208_menu_modules.sql.");
        return null;
      }
      throw new Error(friendlyDbError("reading the active financial year", error));
    }
    return data ? { id: data.id, label: data.label, startDate: data.start_date, endDate: data.end_date } : null;
  }

  /**
   * The financial year a bill belongs to, by its bill date (1 April to 31 March).
   * Bills use year-wise numbers only once years are set up; then a year that is
   * not set up yet (e.g. the first bill on 1 April) is added on its own, so the
   * bill gets the right year's number without anyone remembering to switch years.
   * Returns null when years are not used (classic running numbers).
   */
  async getFinancialYearForDate(date: string): Promise<{ id: string; label: string; startDate: string; endDate: string } | null> {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? String(date) : indiaToday();
    const { data: rows, error } = await this.supabase.from("financial_years").select("*");
    if (error) {
      if (String(error.code) === "42P01" || /financial_years/.test(String(error.message || ""))) return null;
      throw new Error(friendlyDbError("reading the financial years", error));
    }
    const years = Array.isArray(rows) ? rows : [];
    if (years.length === 0) return null;
    const dateOnly = (v: unknown) => String(v || "").slice(0, 10);
    const found = years.find((y: any) => dateOnly(y.start_date) <= day && day <= dateOnly(y.end_date));
    if (found) return { id: found.id, label: found.label, startDate: dateOnly(found.start_date), endDate: dateOnly(found.end_date) };

    const [yy, mm] = day.split("-").map(Number);
    const startYear = mm >= 4 ? yy : yy - 1;
    const label = `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
    const startDate = `${startYear}-04-01`;
    const endDate = `${startYear + 1}-03-31`;
    const sameLabel = years.find((y: any) => y.label === label);
    if (sameLabel) return { id: sameLabel.id, label: sameLabel.label, startDate: dateOnly(sameLabel.start_date), endDate: dateOnly(sameLabel.end_date) };
    const { data: created, error: insErr } = await this.supabase
      .from("financial_years")
      .insert({ label, start_date: startDate, end_date: endDate, is_active: false })
      .select()
      .single();
    if (insErr) {
      // Someone else added it at the same moment: read it back.
      const { data: again } = await this.supabase.from("financial_years").select("*").eq("label", label).maybeSingle();
      if (again) return { id: again.id, label: again.label, startDate: dateOnly(again.start_date), endDate: dateOnly(again.end_date) };
      throw new Error(friendlyDbError("adding the financial year", insErr));
    }
    return { id: created.id, label: created.label, startDate, endDate };
  }

  /** <invoicePrefix><FY label>/<0001>, e.g. TNS-2026-27/0001. Caller holds the company row lock in transactions. */
  private async nextFinancialYearInvoiceNumber(
    comp: Company,
    fy: { id: string; label: string }
  ): Promise<string> {
    const prefix = `${comp.invoicePrefix || "TNS-"}${fy.label}/`;
    const { data: seq, error: seqError } = await this.supabase
      .from("document_sequences")
      .select("*")
      .eq("company_id", comp.id)
      .eq("financial_year_id", fy.id)
      .eq("doc_type", "INVOICE")
      .maybeSingle();
    if (seqError) throw new Error(friendlyDbError("reading the bill number sequence", seqError));

    let num = seq ? Number(seq.next_no) || 1 : 1;
    let candidate = `${prefix}${String(num).padStart(4, "0")}`;
    while (true) {
      candidate = `${prefix}${String(num).padStart(4, "0")}`;
      const { data } = await this.supabase.from("bills").select("id").eq("bill_number", candidate).maybeSingle();
      if (!data) break;
      num++;
    }

    const now = new Date().toISOString();
    const { error: saveError } = seq
      ? await this.supabase
          .from("document_sequences")
          .update({ next_no: num + 1, updated_at: now })
          .eq("company_id", comp.id)
          .eq("financial_year_id", fy.id)
          .eq("doc_type", "INVOICE")
      : await this.supabase
          .from("document_sequences")
          .insert({ company_id: comp.id, financial_year_id: fy.id, doc_type: "INVOICE", next_no: num + 1, updated_at: now });
    if (saveError) throw new Error(friendlyDbError("saving the bill number sequence", saveError));
    return candidate;
  }

  async getNextDocumentNumber(
    companyId: string,
    docType: "INVOICE" | "QUOTATION" | "GATE_PASS",
    forDate?: string
  ): Promise<string> {
    const comp = await this.getCompany(companyId, { forUpdate: Boolean(this.executorOverride) });
    if (!comp) throw new Error("Issuing company not found");

    let num = 1;
    let prefix = "TNS-";

    if (docType === "INVOICE") {
      // The year of the bill date, not whichever year is switched on in Settings
      const billFy = await this.getFinancialYearForDate(forDate || indiaToday());
      if (billFy) return this.nextFinancialYearInvoiceNumber(comp, billFy);
      num = comp.nextInvoiceNo || 1;
      prefix = comp.invoicePrefix || "TNS-";
      let candidate = `${prefix}${String(num).padStart(4, "0")}`;
      while (true) {
        candidate = `${prefix}${String(num).padStart(4, "0")}`;
        const { data } = await this.supabase
          .from("bills")
          .select("id")
          .eq("bill_number", candidate)
          .maybeSingle();
        if (!data) break;
        num++;
      }
      await this.updateCompany(companyId, { nextInvoiceNo: num + 1 });
      return candidate;
    } else if (docType === "QUOTATION") {
      num = comp.nextQuotationNo || 1;
      prefix = comp.quotationPrefix || "TNQ-";
      let candidate = `${prefix}${String(num).padStart(4, "0")}`;
      while (true) {
        candidate = `${prefix}${String(num).padStart(4, "0")}`;
        const { data } = await this.supabase
          .from("quotations")
          .select("id")
          .eq("quotation_number", candidate)
          .maybeSingle();
        if (!data) break;
        num++;
      }
      await this.updateCompany(companyId, { nextQuotationNo: num + 1 });
      return candidate;
    } else {
      num = comp.nextGatePassNo || 1;
      prefix = comp.gatePassPrefix || "TNGP-";
      let candidate = `${prefix}${String(num).padStart(4, "0")}`;
      while (true) {
        candidate = `${prefix}${String(num).padStart(4, "0")}`;
        const { data } = await this.supabase
          .from("gate_passes")
          .select("id")
          .eq("gate_pass_number", candidate)
          .maybeSingle();
        if (!data) break;
        num++;
      }
      await this.updateCompany(companyId, { nextGatePassNo: num + 1 });
      return candidate;
    }
  }

  // ==========================================================================
  // CATEGORIES
  // ==========================================================================
  async getCategories(): Promise<Category[]> {
    const { data, error } = await this.supabase
      .from("categories")
      .select("*")
      .order("name", { ascending: true });
    if (error) throw new Error(friendlyDbError("fetching categories", error));
    return (data || []).map(mapCategoryFromRow);
  }

  async getCategory(id: string): Promise<Category | undefined> {
    const { data, error } = await this.supabase
      .from("categories")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching category", error));
    return data ? mapCategoryFromRow(data) : undefined;
  }

  async createCategory(data: Partial<Category>): Promise<Category> {
    const id = data.id || crypto.randomUUID();
    const newCat: Category = {
      id,
      name: data.name!,
      code: data.code || data.name!.slice(0, 4).toUpperCase(),
      description: data.description || "",
      parentId: data.parentId || null,
      isActive: data.isActive !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapCategoryToRow(newCat);
    const { data: inserted, error } = await this.supabase
      .from("categories")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating category", error));
    return mapCategoryFromRow(inserted);
  }

  // ==========================================================================
  // PRODUCTS & SHARED INVENTORY
  // ==========================================================================
  async getProducts(): Promise<Product[]> {
    const { data, error } = await this.supabase
      .from("products")
      .select("*")
      .order("name", { ascending: true });
    if (error) throw new Error(friendlyDbError("fetching products", error));
    return (data || []).map(mapProductFromRow);
  }

  async getProduct(id: string, options?: { forUpdate?: boolean }): Promise<Product | undefined> {
    // Look up by ID or SKU (supports both legacy p1 and new UUIDs)
    let query = this.supabase
      .from("products")
      .select("*")
      .or(`id.eq.${id},sku.eq.${id}`);

    if (options?.forUpdate && typeof (query as any).forUpdate === "function") {
      query = (query as any).forUpdate();
    }

    const { data, error } = await query.maybeSingle();

    if (error) throw new Error(friendlyDbError("fetching product", error));
    return data ? mapProductFromRow(data) : undefined;
  }

  async createProduct(data: any): Promise<Product> {
    const id = data.id || crypto.randomUUID();
    const totalOwned = Number(data.totalOwnedQuantity || 0);
    const available = data.availableQuantity !== undefined ? Number(data.availableQuantity) : totalOwned;

    const newProduct: Product = {
      ...data,
      id,
      sku: data.sku || id,
      totalOwnedQuantity: totalOwned,
      availableQuantity: available,
      reservedQuantity: Number(data.reservedQuantity || 0),
      rentedQuantity: Number(data.rentedQuantity || 0),
      damagedQuantity: Number(data.damagedQuantity || 0),
      missingQuantity: Number(data.missingQuantity || 0),
      maintenanceQuantity: Number(data.maintenanceQuantity || 0),
      defaultRentalRate: Number(data.defaultRentalRate || 0),
      securityDepositAmount: Number(data.securityDepositAmount || 0),
      replacementValue: Number(data.replacementValue || 0),
      isActive: data.isActive !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapProductToRow(newProduct);
    const { data: inserted, error } = await this.supabase
      .from("products")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating product", error));
    return mapProductFromRow(inserted);
  }

  async updateProduct(id: string, updates: Partial<Product>): Promise<Product> {
    const existing = await this.getProduct(id);
    if (!existing) throw new Error(`Product ${id} not found`);

    const row = mapProductToRow({
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("products")
      .update(row)
      .eq("id", existing.id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating product", error));
    return mapProductFromRow(updated);
  }

  /**
   * Safe edit for the Products screen / products API. Counts kept by other screens (available,
   * reserved, rented, missing, maintenance) are never taken from the request. Only total owned and
   * damaged may change; then available is worked out again from the live (locked) row and each
   * change is written to inventory_movements. Dispatch and return code keep using updateProduct.
   */
  async updateProductDetails(id: string, updates: Partial<Product>, actorName?: string | null): Promise<Product> {
    return this.withTransaction(async (tx) => {
      const live = await tx.getProduct(id, { forUpdate: true });
      if (!live) throw new Error("Product not found.");

      const details: Partial<Product> = { ...updates };
      for (const key of [
        "id", "createdAt", "updatedAt", "totalOwnedQuantity", "damagedQuantity", "availableQuantity",
        "reservedQuantity", "rentedQuantity", "missingQuantity", "maintenanceQuantity",
      ] as const) {
        delete details[key];
      }
      if (details.name !== undefined && !String(details.name || "").trim()) throw new Error("Product name is required.");

      const count = (value: unknown, current: number, label: string): number => {
        if (value === undefined || value === null || value === "") return current;
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0) throw new Error(`${label} must be a whole number, 0 or more.`);
        return n;
      };
      const ownedBefore = live.totalOwnedQuantity || 0;
      const damagedBefore = live.damagedQuantity || 0;
      const owned = count(updates.totalOwnedQuantity, ownedBefore, "Total owned");
      const damaged = count(updates.damagedQuantity, damagedBefore, "Damaged");
      if (owned === ownedBefore && damaged === damagedBefore) return tx.updateProduct(live.id, details);

      const tiedUp =
        (live.reservedQuantity || 0) + (live.rentedQuantity || 0) + damaged +
        (live.missingQuantity || 0) + (live.maintenanceQuantity || 0);
      const available = owned - tiedUp;
      if (available < 0) {
        throw new Error(`Total owned cannot be less than the pieces out on rent, damaged or missing (${tiedUp}).`);
      }

      const saved = await tx.updateProduct(live.id, {
        ...details,
        totalOwnedQuantity: owned,
        damagedQuantity: damaged,
        availableQuantity: available,
      });

      const tail = `on the Products screen${actorName ? ` by ${actorName}` : ""}. Ready to rent ${live.availableQuantity || 0} → ${available}.`;
      const moves: { movement_type: string; quantity_change: number; notes: string }[] = [];
      if (owned !== ownedBefore) {
        moves.push({ movement_type: "MANUAL_ADJUSTMENT", quantity_change: owned - ownedBefore, notes: `Total owned changed ${ownedBefore} → ${owned} ${tail}` });
      }
      if (damaged !== damagedBefore) {
        moves.push({
          movement_type: damaged < damagedBefore && owned === ownedBefore ? "REPAIR_RESTORE" : "MANUAL_ADJUSTMENT",
          quantity_change: damagedBefore - damaged,
          notes: `Damaged changed ${damagedBefore} → ${damaged} ${tail}`,
        });
      }
      for (const m of moves) {
        const { error: moveErr } = await tx.supabase.from("inventory_movements").insert({
          product_id: live.id,
          reference_type: "PRODUCT_EDIT",
          reference_id: live.id,
          balance_after: available,
          ...m,
        });
        if (moveErr) throw new Error(friendlyDbError("saving the stock history", moveErr));
      }
      return saved;
    });
  }

  async deleteProduct(id: string): Promise<boolean> {
    const existing = await this.getProduct(id);
    if (!existing) return false;

    const { error } = await this.supabase.from("products").delete().eq("id", existing.id);
    if (error) throw new Error(friendlyDbError("deleting product", error));
    return true;
  }

  // ==========================================================================
  // CUSTOMERS
  // ==========================================================================
  async getCustomers(): Promise<Customer[]> {
    const { data, error } = await this.supabase
      .from("customers")
      .select("*")
      .order("name", { ascending: true });
    if (error) throw new Error(friendlyDbError("fetching customers", error));
    return (data || []).map(mapCustomerFromRow);
  }

  async getCustomer(id: string): Promise<Customer | undefined> {
    const { data, error } = await this.supabase
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching customer", error));
    return data ? mapCustomerFromRow(data) : undefined;
  }

  async createCustomer(data: any): Promise<Customer> {
    const id = data.id || crypto.randomUUID();
    const newCustomer: Customer = {
      ...data,
      id,
      mobile: data.mobile || data.phone || "",
      billingAddress: data.billingAddress || data.address || "",
      state: data.state || "Tamil Nadu",
      isActive: data.isActive !== false,
      branches: Array.isArray(data.branches) ? data.branches : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapCustomerToRow(newCustomer);
    const { data: inserted, error } = await this.supabase
      .from("customers")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating customer", error));
    return mapCustomerFromRow(inserted);
  }

  async updateCustomer(id: string, updates: Partial<Customer>): Promise<Customer> {
    const row = mapCustomerToRow({
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("customers")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating customer", error));
    return mapCustomerFromRow(updated);
  }

  async deleteCustomer(id: string): Promise<boolean> {
    const { error } = await this.supabase.from("customers").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting customer", error));
    return true;
  }

  /**
   * Ensures a valid UUID customerId is always resolved and referenced in the database.
   * If an existing customer matches the phone or name, their UUID is reused.
   * If the customer does not exist, a customer master record is automatically created in Supabase.
   */
  async ensureCustomerId(data: {
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    customerGstin?: string | null;
    companyId?: string;
  }): Promise<string> {
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (data.customerId && UUID_REGEX.test(data.customerId)) {
      return data.customerId;
    }

    const phone = (data.customerPhone || "").trim();
    const name = (data.customerName || "").trim();

    // 1. Try finding existing customer by phone
    if (phone) {
      const { data: existingByPhone } = await this.supabase
        .from("customers")
        .select("id")
        .eq("mobile", phone)
        .limit(1)
        .maybeSingle();
      if (existingByPhone?.id) return existingByPhone.id;
    }

    // 2. Try finding existing customer by name
    if (name) {
      const { data: existingByName } = await this.supabase
        .from("customers")
        .select("id")
        .ilike("name", name)
        .limit(1)
        .maybeSingle();
      if (existingByName?.id) return existingByName.id;
    }

    // 3. Auto-create new customer in customers table
    const newCustId = crypto.randomUUID();
    const newCustRow = mapCustomerToRow({
      id: newCustId,
      name: name || "Direct Customer",
      mobile: phone || "0000000000",
      billingAddress: data.customerAddress || "Tamil Nadu",
      gstin: data.customerGstin || null,
      state: "Tamil Nadu",
      isActive: true,
      branches: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const { data: inserted, error } = await this.supabase
      .from("customers")
      .insert(newCustRow)
      .select("id")
      .single();

    if (error) {
      console.warn("Auto-create customer returned notice:", error.message);
      return newCustId;
    }

    return inserted?.id || newCustId;
  }

  // ==========================================================================
  // QUOTATIONS
  // ==========================================================================
  async getQuotations(): Promise<Quotation[]> {
    const { data, error } = await this.supabase
      .from("quotations")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching quotations", error));
    return (data || []).map((row) => mapQuotationFromRow(row));
  }

  async getQuotation(id: string, options?: { forUpdate?: boolean }): Promise<Quotation | undefined> {
    let query = this.supabase
      .from("quotations")
      .select("*")
      .eq("id", id);
    if (options?.forUpdate && typeof (query as any).forUpdate === "function") {
      query = (query as any).forUpdate();
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching quotation", error));
    if (!data) return undefined;

    // Fetch quotation items
    const { data: items } = await this.supabase
      .from("quotation_items")
      .select("*")
      .eq("quotation_id", id)
      .order("position", { ascending: true });

    // Fetch quotation branches
    const { data: branches } = await this.supabase
      .from("quotation_branches")
      .select("*")
      .eq("quotation_id", id)
      .order("section_order", { ascending: true });

    const mappedItems = (items || []).map(mapQuotationItemFromRow);
    const quote = mapQuotationFromRow(data, mappedItems);

    if (branches && branches.length > 0) {
      quote.branches = branches.map((b) => ({
        id: b.id,
        quotationId: b.quotation_id,
        branchName: b.branch_name,
        deliveryAddress: b.delivery_address,
        sectionOrder: b.section_order,
        branchSubtotal: Number(b.branch_subtotal || 0),
        items: mappedItems.filter((it) => !it.quotationBranchId || it.quotationBranchId === b.id),
      }));
    }

    return quote;
  }

  async createQuotation(data: any): Promise<Quotation> {
    // All or nothing: a failed save (e.g. Save pressed twice) leaves no empty quotation and uses no number
    if (this.executorOverride) {
      return this.executeCreateQuotation(data);
    }
    return this.withTransaction((txStore) => txStore.executeCreateQuotation(data));
  }

  private async executeCreateQuotation(data: any): Promise<Quotation> {
    const company = await this.getCompany(data.companyId, { forUpdate: Boolean(this.executorOverride) });
    if (!company) throw new Error("Issuing company required");
    const dateError = getRentalDateError(data.rentalStartDate, data.rentalEndDate);
    if (dateError) throw new Error(dateError); // checked before a quotation number is allocated

    const quotationNumber = await this.getNextDocumentNumber(data.companyId, "QUOTATION");
    const quoteId = toValidUuid(data.id);

    const calculatedDays =
      data.rentalStartDate && data.rentalEndDate
        ? calculateRentalDays(data.rentalStartDate, data.rentalEndDate)
        : 1;
    const rentalDuration = Math.max(1, (data.rentalDays !== undefined ? Number(data.rentalDays) : calculatedDays) || 1);

    const branchItems = data.branches && Array.isArray(data.branches)
      ? data.branches.flatMap((b: any) => b.items || [])
      : [];
    const inputLines = (data.documentLines && data.documentLines.length > 0)
      ? data.documentLines
      : (data.items && data.items.length > 0)
      ? data.items
      : branchItems;

    const flatItems: QuotationItem[] = [];

    inputLines.forEach((it: any, itIdx: number) => {
      const isNote = it.entryType === "note" || (!it.productId && (it.text || it.itemName));
      const pos = it.position !== undefined ? Number(it.position) : itIdx + 1;

      if (isNote) {
        flatItems.push({
          id: toValidUuid(it.id),
          quotationId: quoteId,
          entryType: "note",
          position: pos,
          itemOrder: pos,
          text: it.text || it.itemName || "",
          productId: "",
          itemName: it.text || it.itemName || "Note",
          sizeSpec: "",
          quantity: 0,
          days: 0,
          unitPrice: 0,
          amount: 0,
          notes: null,
        });
      } else {
        const qty = Number(it.quantity) || 1;
        const days = it.days !== undefined ? Number(it.days) : (it.rentalDurationDays !== undefined ? Number(it.rentalDurationDays) : rentalDuration);
        const unitPrice = Number(it.unitPrice ?? it.rentalRate ?? 0);
        const amount = it.amount !== undefined ? Number(it.amount) : (it.lineTotal !== undefined ? Number(it.lineTotal) : Math.round(qty * days * unitPrice * 100) / 100);

        flatItems.push({
          id: toValidUuid(it.id),
          quotationId: quoteId,
          entryType: "product",
          position: pos,
          itemOrder: pos,
          text: null,
          productId: it.productId,
          itemName: it.itemName,
          sizeSpec: it.sizeSpec || "",
          quantity: qty,
          days,
          unitPrice,
          amount,
          notes: it.notes || null,
        });
      }
    });

    const subtotal = flatItems.reduce((acc, it) => acc + (it.amount || 0), 0);
    const transport = Number(data.transportCharges || 0);
    const loading = Number(data.loadingCharges || 0);
    const labor = Number(data.laborCharges || 0);
    // Named charges typed by staff; their total is the "other charges" amount
    const extraCharges = cleanExtraCharges(data.extraCharges);
    const other = extraCharges.length > 0 ? extraChargesTotal(extraCharges) : Number(data.otherCharges || 0);
    const discount = Number(data.discountAmount || 0);

    const isInterState = isInterStateSupply(company.state, data.supplyState);

    const financials = calculateDocumentFinancials({
      taxType: company.gstType,
      itemsSubtotal: subtotal,
      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      discountAmount: discount,
      isInterState,
    });

    const notesList = Array.isArray(data.notesList)
      ? data.notesList
      : data.notes
      ? data.notes.split("\n").map((n: string) => n.trim()).filter(Boolean)
      : [];

    const rentalStartDate = data.rentalStartDate || indiaToday();
    const rentalEndDate = data.rentalEndDate || indiaDateIn(rentalDuration);

    const customerId = await this.ensureCustomerId({
      customerId: data.customerId,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerAddress: data.customerAddress,
      customerGstin: data.customerGstin,
      companyId: data.companyId,
    });

    const newQuote: Quotation = {
      id: quoteId,
      quotationNumber,
      revisionNumber: 1,
      companyId: data.companyId,
      companySnapshot: company,
      customerId,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerAddress: data.customerAddress || "",
      customerGstin: data.customerGstin || null,
      quotationDate: data.quotationDate || indiaToday(),
      supplyDate: data.supplyDate || rentalStartDate,
      placeOfSupply: data.placeOfSupply || company.placeOfSupply,
      supplyState: data.supplyState || null,
      deliveryDate: data.deliveryDate || null,
      eventName: String(data.eventName || "").trim() || null,
      deliveryTime: data.deliveryTime || null,
      deliveryLocation: data.deliveryLocation || null,
      rentalStartDate,
      rentalEndDate,
      rentalDays: rentalDuration,
      status: (data.status as any) || "ISSUED",
      taxType: company.gstType,
      subtotal: financials.subtotal,

      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      extraCharges,
      discountAmount: discount,
      taxableAmount: financials.taxableAmount,
      cgstRate: financials.cgstRate,
      cgstAmount: financials.cgstAmount,
      sgstRate: financials.sgstRate,
      sgstAmount: financials.sgstAmount,
      igstRate: financials.igstRate,
      igstAmount: financials.igstAmount,
      totalTax: financials.totalTax,
      grandTotal: financials.grandTotal,
      advanceRequired: Number(data.advanceRequired || 0),
      securityDepositRequired: Number(data.securityDepositRequired || 0),
      amountInWords: numberToIndianWords(financials.grandTotal),
      notes: data.notes || null,
      notesList,
      termsAndConditions: data.termsAndConditions || company.termsAndConditions,
      documentLines: flatItems.map((it, lineIdx) => ({
        id: it.id,
        entryType: it.entryType || "product",
        position: it.position || it.itemOrder,
        text: it.text || (it.entryType === "note" ? it.itemName : undefined),
        productId: it.productId,
        itemName: it.itemName,
        sizeSpec: it.sizeSpec,
        quantity: it.quantity,
        days: it.days,
        unitPrice: it.unitPrice,
        amount: it.amount,
        notes: it.notes,
        // Hall / room typed for this item (kept with the line so it reaches the bill, PDF and gate pass)
        deliveryLocation: (inputLines[lineIdx] as any)?.deliveryLocation || null,
      })),
      items: flatItems,
      createdBy: data.actor?.name || "System",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapQuotationToRow(newQuote);
    const { data: inserted, error } = await this.supabase
      .from("quotations")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating quotation", error));

    // Insert quotation branches and quotation items
    const branchesToInsert = (data.branches && Array.isArray(data.branches) && data.branches.length > 0)
      ? data.branches
      : [
          {
            branchName: "Main Branch",
            branchAddress: data.customerAddress || "Tamil Nadu",
            items: flatItems,
          },
        ];

    const createdBranches: QuotationBranch[] = [];

    for (let bIdx = 0; bIdx < branchesToInsert.length; bIdx++) {
      const b = branchesToInsert[bIdx];
      const branchId = toValidUuid(b.id);
      const bItems = b.items && b.items.length > 0 ? b.items : flatItems;
      const bSubtotal = bItems.reduce((acc: number, it: any) => acc + (Number(it.amount || it.lineTotal) || 0), 0);

      await this.supabase.from("quotation_branches").insert({
        id: branchId,
        quotation_id: quoteId,
        branch_name: b.branchName || "Main Branch",
        delivery_address: b.branchAddress || data.customerAddress || "Tamil Nadu",
        section_order: bIdx + 1,
        branch_subtotal: bSubtotal || financials.subtotal,
        created_at: new Date().toISOString(),
      });

      const branchQuotationItems: QuotationItem[] = [];

      const itemRows = bItems.map((it: any, itIdx: number) => {
        const qty = it.entryType === "note" ? 0 : Number(it.quantity) || 1; // note lines carry no quantity
        const days = it.days !== undefined ? Number(it.days) : (it.rentalDurationDays !== undefined ? Number(it.rentalDurationDays) : rentalDuration);
        const unitPrice = Number(it.unitPrice ?? it.rentalRate ?? 0);
        const amount = it.amount !== undefined ? Number(it.amount) : (it.lineTotal !== undefined ? Number(it.lineTotal) : Math.round(qty * days * unitPrice * 100) / 100);
        const qItem: QuotationItem = {
          id: toValidUuid(it.id),
          quotationId: quoteId,
          quotationBranchId: branchId,
          entryType: it.entryType || "product",
          position: it.position !== undefined ? Number(it.position) : itIdx + 1,
          text: it.text || null,
          productId: it.productId || null,
          itemName: it.itemName,
          sizeSpec: it.sizeSpec || null,
          quantity: qty,
          days,
          unitPrice,
          amount,
          itemOrder: it.itemOrder !== undefined ? Number(it.itemOrder) : itIdx + 1,
          notes: it.notes || null,
        };
        branchQuotationItems.push(qItem);

        return {
          id: qItem.id,
          quotation_id: quoteId,
          quotation_branch_id: branchId,
          entry_type: qItem.entryType,
          position: qItem.position,
          text: qItem.text,
          product_id: qItem.productId,
          item_name: qItem.itemName,
          size_spec: qItem.sizeSpec,
          quantity: qItem.quantity,
          days: qItem.days,
          unit_price: qItem.unitPrice,
          amount: qItem.amount,
          item_order: qItem.itemOrder,
          notes: qItem.notes,
          created_at: new Date().toISOString(),
        };
      });

      if (itemRows.length > 0) {
        const { error: itemErr } = await this.supabase.from("quotation_items").insert(itemRows);
        if (itemErr) throw new Error(friendlyDbError("inserting quotation items", itemErr));
      }

      createdBranches.push({
        id: branchId,
        quotationId: quoteId,
        branchName: b.branchName || "Main Branch",
        deliveryAddress: b.branchAddress || data.customerAddress || "Tamil Nadu",
        sectionOrder: bIdx + 1,
        branchSubtotal: bSubtotal || financials.subtotal,
        items: branchQuotationItems,
      });
    }

    const result = mapQuotationFromRow(inserted, flatItems);
    result.branches = createdBranches;

    try {
      const resolvedActor = this.resolveActor(data.actor);
      await this.recordAuditLog({
        entityType: "QUOTATION",
        entityId: result.id,
        entityNumber: result.quotationNumber,
        customerName: result.customerName,
        action: "QUOTATION_CREATED",
        actionLabel: "Quotation Created",
        actor: resolvedActor,
        details: {
          summary: `Quotation #${result.quotationNumber} created for ${result.customerName} by ${resolvedActor.name} (${resolvedActor.role})`,
          grandTotal: result.grandTotal,
          rentalDays: result.rentalDays,
          itemsCount: flatItems.length,
        },
      });
    } catch (auditErr) {
      console.error("[createQuotation] Failed to record audit log:", auditErr);
    }

    return result;
  }

  async updateQuotation(id: string, updates: Partial<Quotation>, actor?: any): Promise<Quotation> {
    if (this.executorOverride) {
      return this.executeUpdateQuotation(id, updates, actor);
    }
    return this.withTransaction((txStore) => txStore.executeUpdateQuotation(id, updates, actor));
  }

  private async executeUpdateQuotation(id: string, updates: Partial<Quotation>, actor?: any): Promise<Quotation> {
    const existing = await this.getQuotation(id);
    if (!existing) throw new Error(`Quotation ${id} not found`);

    // A finished (converted) quotation may still be corrected, but it stays CONVERTED and
    // keeps its bill link. Editing it never changes the bill that was made from it.
    const isFinished = existing.status === "CONVERTED" || Boolean(existing.convertedBillId);
    if (isFinished) {
      const { status: _s, convertedBillId: _b, convertedBillNumber: _n, convertedAt: _a, ...rest } = updates as any;
      updates = rest;
    }

    const dateError = getRentalDateError(
      updates.rentalStartDate ?? existing.rentalStartDate,
      updates.rentalEndDate ?? existing.rentalEndDate
    );
    if (dateError) throw new Error(dateError);

    const lines = updates.documentLines || updates.items;
    if (Array.isArray(lines)) {
      await this.supabase.from("quotation_items").delete().eq("quotation_id", id);
      const branchId = existing.branches?.[0]?.id || toValidUuid(crypto.randomUUID());
      const itemRows = lines.map((it: any, idx: number) => ({
        id: toValidUuid(it.id),
        quotation_id: id,
        quotation_branch_id: branchId,
        entry_type: it.entryType || "product",
        position: it.position !== undefined ? Number(it.position) : idx + 1,
        text: it.text || null,
        product_id: it.productId || null,
        item_name: it.itemName || (it.entryType === "note" ? it.text : "Item"),
        size_spec: it.sizeSpec || null,
        quantity: it.entryType === "note" ? 0 : Number(it.quantity) || 1,
        days: it.entryType === "note" ? 0 : Number(it.days) || 1,
        unit_price: it.entryType === "note" ? 0 : Number(it.unitPrice) || 0,
        amount: it.entryType === "note" ? 0 : Number(it.amount) || 0,
        item_order: it.position !== undefined ? Number(it.position) : idx + 1,
        notes: it.notes || null,
        created_at: new Date().toISOString(),
      }));
      if (itemRows.length > 0) {
        const { error: insertErr } = await this.supabase.from("quotation_items").insert(itemRows);
        if (insertErr) {
          throw new Error(friendlyDbError("inserting quotation items", insertErr));
        }
      }
    }

    if (Array.isArray(updates.extraCharges)) {
      const extraCharges = cleanExtraCharges(updates.extraCharges);
      updates = {
        ...updates,
        extraCharges,
        otherCharges: extraCharges.length > 0 ? extraChargesTotal(extraCharges) : Number(updates.otherCharges ?? 0),
      };
    }

    // Totals are always derived on the server from the lines and charges; the page never sends them, and a stale
    // subtotal/tax/grand total would otherwise stay in the database after every edit.
    const moneyKeys = ["transportCharges", "loadingCharges", "laborCharges", "otherCharges", "discountAmount"] as const;
    if (Array.isArray(lines) || moneyKeys.some((k) => (updates as any)[k] !== undefined)) {
      const company = await this.getCompany(existing.companyId);
      if (company) {
        const sourceLines: any[] = Array.isArray(lines) ? lines : ((existing as any).documentLines || (existing as any).items || []);
        const itemsSubtotal = round2(
          sourceLines
            .filter((l) => (l.entryType || "product") !== "note")
            .reduce((sum, l) => sum + (Number(l.amount) || (Number(l.quantity) || 0) * (Number(l.days) || 1) * (Number(l.unitPrice) || 0)), 0)
        );
        const money = (k: (typeof moneyKeys)[number]) => Number((updates as any)[k] ?? (existing as any)[k] ?? 0);
        const fin = calculateDocumentFinancials({
          taxType: company.gstType,
          itemsSubtotal,
          transportCharges: money("transportCharges"),
          loadingCharges: money("loadingCharges"),
          laborCharges: money("laborCharges"),
          otherCharges: money("otherCharges"),
          discountAmount: money("discountAmount"),
          // Quotations saved before Supply State existed keep the tax split they were issued with (IGST stays IGST).
          isInterState:
            updates.supplyState === undefined && !existing.supplyState
              ? Number(existing.igstAmount || 0) > 0
              : isInterStateSupply(company.state, updates.supplyState !== undefined ? updates.supplyState : existing.supplyState),
        });
        updates = {
          ...updates,
          subtotal: fin.subtotal,
          taxableAmount: fin.taxableAmount,
          cgstRate: fin.cgstRate,
          cgstAmount: fin.cgstAmount,
          sgstRate: fin.sgstRate,
          sgstAmount: fin.sgstAmount,
          igstRate: fin.igstRate,
          igstAmount: fin.igstAmount,
          totalTax: fin.totalTax,
          grandTotal: fin.grandTotal,
          amountInWords: fin.amountInWords,
        };
      }
    }

    if (
      existing.status === "ACCEPTED" &&
      updates.status === undefined &&
      updates.grandTotal !== undefined &&
      round2(Number(updates.grandTotal)) !== round2(Number(existing.grandTotal || 0))
    ) {
      // The customer OK'd a different amount, so they need to OK it again.
      updates = { ...updates, status: "ISSUED", acceptedAt: null, acceptedBy: null };
    }

    const row = mapQuotationToRow({ ...updates, updatedAt: new Date().toISOString() });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("quotations")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating quotation", error));

    if (updates.status !== "CONVERTED") {
      try {
        const resolvedActor = this.resolveActor(actor);
        const changesSummary: string[] = [];
        if (updates.grandTotal !== undefined && Number(updates.grandTotal) !== Number(existing.grandTotal)) {
          changesSummary.push(`Grand total changed from ₹${existing.grandTotal} to ₹${updates.grandTotal}`);
        }
        if (updates.rentalDays !== undefined && Number(updates.rentalDays) !== Number(existing.rentalDays)) {
          changesSummary.push(`Rental days: ${existing.rentalDays}d → ${updates.rentalDays}d`);
        }
        if (updates.advanceRequired !== undefined && Number(updates.advanceRequired) !== Number(existing.advanceRequired)) {
          changesSummary.push(`Advance required: ₹${existing.advanceRequired} → ₹${updates.advanceRequired}`);
        }
        if (updates.customerName && updates.customerName !== existing.customerName) {
          changesSummary.push(`Customer changed to "${updates.customerName}"`);
        }
        if (updates.notes !== undefined && updates.notes !== existing.notes) {
          changesSummary.push("Notes updated");
        }
        if (Array.isArray(lines)) {
          changesSummary.push(`${lines.length} items/lines updated`);
        }

        const summaryText = changesSummary.length > 0
          ? `Quotation #${existing.quotationNumber} updated by ${resolvedActor.name}: ${changesSummary.join("; ")}`
          : `Quotation #${existing.quotationNumber} changes saved by ${resolvedActor.name} (${resolvedActor.role})`;

        // Check if the last log was within 10 seconds to coalesce rapid auto-save ticks
        const { data: recentLogs } = await this.supabase
          .from("audit_logs")
          .select("id, created_at, action, actor_name")
          .eq("entity_id", id)
          .eq("action", "QUOTATION_UPDATED")
          .order("created_at", { ascending: false })
          .limit(1);

        const lastLog = recentLogs?.[0];
        const isRecent = lastLog && (Date.now() - new Date(lastLog.created_at).getTime() < 10000);

        const details = {
          summary: summaryText,
          changes: changesSummary,
          previousGrandTotal: existing.grandTotal,
          newGrandTotal: updates.grandTotal ?? existing.grandTotal,
          itemsCount: lines ? lines.length : existing.items?.length,
        };

        if (isRecent) {
          await this.supabase
            .from("audit_logs")
            .update({
              details,
              action_label: "Quotation Changes Saved",
              created_at: new Date().toISOString(),
            })
            .eq("id", lastLog.id);
        } else {
          await this.recordAuditLog({
            entityType: "QUOTATION",
            entityId: id,
            entityNumber: existing.quotationNumber,
            customerName: updates.customerName || existing.customerName,
            action: "QUOTATION_UPDATED",
            actionLabel: "Quotation Changes Saved",
            actor: resolvedActor,
            details,
          });
        }
      } catch (auditErr) {
        console.error("[updateQuotation] Failed to record quotation update audit log:", auditErr);
      }
    }

    return mapQuotationFromRow(updated);
  }

  async updateQuotationStatus(id: string, status: any, actor?: any): Promise<Quotation> {
    return this.setQuotationStatus(id, status, actor);
  }

  /**
   * Customer OK'd / said no / back to waiting / sent / cancelled. "Bill made" is set only by making the bill.
   */
  async setQuotationStatus(id: string, nextStatus: string, actor?: any): Promise<Quotation> {
    const next = String(nextStatus || "").toUpperCase() === "APPROVED" ? "ACCEPTED" : String(nextStatus || "").toUpperCase();
    const allowed = ["ISSUED", "SENT", "ACCEPTED", "REJECTED", "CANCELLED"];
    if (!allowed.includes(next)) throw new Error("That status cannot be set by hand.");
    const quote = await this.getQuotation(id);
    if (!quote) throw new Error("Quotation not found");
    if (quote.status === "CONVERTED" || quote.convertedBillId) {
      throw new Error(`A bill is already made from quotation ${quote.quotationNumber}. Make changes on the bill.`);
    }
    if (quote.status === "CANCELLED" && next !== "ISSUED") {
      throw new Error(`Quotation ${quote.quotationNumber} is cancelled.`);
    }
    // Sharing again never undoes the customer's answer.
    if (next === "SENT" && !["DRAFT", "ISSUED", "REQUIRES_REVISION"].includes(quote.status)) return quote;
    if (next === quote.status) return quote;

    const resolvedActor = this.resolveActor(actor);
    const now = new Date().toISOString();
    const patch: Record<string, any> = { status: next, updated_at: now };
    if (next === "ACCEPTED") {
      patch.accepted_at = now;
      patch.accepted_by = resolvedActor?.name || null;
    } else {
      patch.accepted_at = null;
      patch.accepted_by = null;
    }
    if (next === "SENT") patch.sent_at = now;

    const { error } = await this.supabase.from("quotations").update(patch).eq("id", id);
    if (error) throw new Error(friendlyDbError("updating quotation status", error));

    const words: Record<string, string> = {
      ACCEPTED: "Customer OK'd",
      REJECTED: "Customer said no",
      ISSUED: "Back to waiting for OK",
      SENT: "Sent to customer",
      CANCELLED: "Quotation cancelled",
    };
    try {
      await this.recordAuditLog({
        entityType: "QUOTATION",
        entityId: quote.id,
        entityNumber: quote.quotationNumber,
        customerName: quote.customerName,
        action: "QUOTATION_STATUS_CHANGED",
        actionLabel: words[next],
        actor: resolvedActor,
        details: { summary: `${words[next]} on quotation ${quote.quotationNumber}`, from: quote.status, to: next },
      });
    } catch (auditErr) {
      console.error("[setQuotationStatus] Could not record audit log:", auditErr);
    }
    const fresh = await this.getQuotation(id);
    if (!fresh) throw new Error("Quotation not found");
    return fresh;
  }

  /** A bill stops being a Draft once it is shared, printed or marked as sent. Only the first time is kept. */
  async markBillSent(billId: string, actor?: any): Promise<{ sentAt: string; alreadySent: boolean }> {
    const { data: row, error } = await this.supabase.from("bills").select("id, bill_number, customer_name, status, sent_at").eq("id", billId).maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching bill", error));
    if (!row) throw new Error("Bill not found");
    if (row.sent_at) return { sentAt: row.sent_at, alreadySent: true };
    if (row.status === "CANCELLED") throw new Error("This bill is cancelled.");
    const resolvedActor = this.resolveActor(actor);
    const now = new Date().toISOString();
    const { error: upErr } = await this.supabase
      .from("bills")
      .update({ sent_at: now, sent_by: resolvedActor?.name || null, updated_at: now })
      .eq("id", billId)
      .is("sent_at", null);
    if (upErr) throw new Error(friendlyDbError("marking bill as sent", upErr));
    try {
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: billId,
        entityNumber: row.bill_number,
        customerName: row.customer_name,
        action: "BILL_SENT",
        actionLabel: "Bill sent to customer",
        actor: resolvedActor,
        details: { summary: `Bill ${row.bill_number} sent to the customer` },
      });
    } catch (auditErr) {
      console.error("[markBillSent] Could not record audit log:", auditErr);
    }
    return { sentAt: now, alreadySent: false };
  }

  async reviseQuotation(id: string, data: any, actor?: any): Promise<Quotation> {
    return this.updateQuotation(id, data, actor);
  }

  // ==========================================================================
  // BILLS & INVOICES
  // ==========================================================================
  async getBills(): Promise<Bill[]> {
    const { data, error } = await this.supabase
      .from("bills")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching bills", error));
    const billRows = data || [];
    if (billRows.length === 0) return [];

    const billIds = billRows.map((r: any) => r.id).filter(Boolean);

    // Batched query 1: Fetch gate passes for all loaded bills
    const { data: allGps, error: gpErr } = await this.supabase
      .from("gate_passes")
      .select("id, bill_id, status")
      .in("bill_id", billIds);
    if (gpErr) throw new Error(friendlyDbError("fetching gate passes for bills", gpErr));

    const gps = allGps || [];
    const gpIds = gps.map((gp: any) => gp.id).filter(Boolean);

    // Map billId -> list of gate passes
    const billGpsMap = new Map<string, any[]>();
    for (const gp of gps) {
      if (gp.bill_id) {
        const list = billGpsMap.get(gp.bill_id) || [];
        list.push(gp);
        billGpsMap.set(gp.bill_id, list);
      }
    }

    // Batched query 2: Fetch gate pass items for all loaded gate passes
    const gpItemsByGpId = new Map<string, any[]>();
    if (gpIds.length > 0) {
      const { data: allGpi, error: gpiErr } = await this.supabase
        .from("gate_pass_items")
        .select("id, gate_pass_id, quantity_dispatched, quantity_returned, quantity_damaged, quantity_missing")
        .in("gate_pass_id", gpIds);
      if (gpiErr) throw new Error(friendlyDbError("fetching gate pass items for bills", gpiErr));

      for (const gpi of allGpi || []) {
        if (gpi.gate_pass_id) {
          const list = gpItemsByGpId.get(gpi.gate_pass_id) || [];
          list.push(gpi);
          gpItemsByGpId.set(gpi.gate_pass_id, list);
        }
      }
    }

    return billRows.map((row: any) => {
      const bill = mapBillFromRow(row);
      const billGps = billGpsMap.get(row.id) || [];
      const hasGps = billGps.length > 0;

      let dispatchedFromGps = 0;
      let returnedFromGps = 0;
      let damagedFromGps = 0;
      let missingFromGps = 0;

      for (const gp of billGps) {
        const items = gpItemsByGpId.get(gp.id) || [];
        for (const item of items) {
          dispatchedFromGps += Number(item.quantity_dispatched || 0);
          returnedFromGps += Number(item.quantity_returned || 0);
          damagedFromGps += Number(item.quantity_damaged || 0);
          missingFromGps += Number(item.quantity_missing || 0);
        }
      }

      const totalDispatched = dispatchedFromGps > 0
        ? dispatchedFromGps
        : (hasGps ? Number(bill.totalDispatched || 0) : 0);

      bill.totalDispatched = totalDispatched;

      if (hasGps) {
        // Goods went out on gate passes, so those hold the real return counts
        bill.totalReturnedGood = returnedFromGps;
        bill.totalDamaged = damagedFromGps;
        bill.totalMissing = missingFromGps;
      } else if (["", "ACTIVE", "ISSUED", "DRAFT"].includes(String(bill.status || "").toUpperCase())) {
        // Not sent yet: nothing can have come back
        bill.totalReturnedGood = 0;
        bill.totalDamaged = 0;
        bill.totalMissing = 0;
      }

      bill.status = computeBillOperationalStatus({
        currentStatus: bill.status,
        totalDispatched,
        hasGatePasses: hasGps,
        totalReturnedGood: bill.totalReturnedGood,
        totalDamaged: bill.totalDamaged,
        totalMissing: bill.totalMissing,
        incidents: bill.incidents,
        documentLines: bill.documentLines,
      });

      return bill;
    });
  }

  /** Damage/missing records built from bill lines, for bills whose records were only kept on the lines */
  private incidentsFromLines(billId: string, bill: Bill, lines: Array<DocumentLine | BillItem>): DamageMissingIncident[] {
    const out: DamageMissingIncident[] = [];
    const date = bill.actualReturnDate || bill.updatedAt?.split("T")[0] || indiaToday();
    for (const line of lines || []) {
      if (line.entryType === "note" || !line.productId) continue;
      for (const type of ["DAMAGED", "MISSING"] as const) {
        const qty = Math.max(0, Number(type === "DAMAGED" ? line.quantityDamaged : line.quantityMissing) || 0);
        if (qty <= 0) continue;
        const status: IncidentChargeStatus = (type === "DAMAGED" ? line.damageChargeDecision : line.missingChargeDecision) || "PENDING_DECISION";
        const proposed = Math.max(0, Number(type === "DAMAGED" ? line.damageChargeAmount : line.missingChargeAmount) || 0);
        out.push({
          id: `inc-${type === "DAMAGED" ? "dam" : "mis"}-${line.id || line.productId}`,
          billId,
          productId: line.productId,
          productName: line.itemName || "Rental Product",
          quantityAffected: qty,
          type,
          description: (type === "DAMAGED" ? line.damageNotes : line.missingNotes) || line.notes || (type === "DAMAGED" ? "Damaged during rental" : "Missing during rental"),
          inspectionDate: date,
          proposedCharge: proposed,
          finalApprovedCharge: status === "ADD_CHARGE" ? proposed : 0,
          chargeApprovalStatus: status,
        });
      }
    }
    return out;
  }

  async getBill(id: string, options?: { forUpdate?: boolean }): Promise<Bill | undefined> {
    let query = this.supabase
      .from("bills")
      .select("*")
      .eq("id", id);
    if (options?.forUpdate && typeof (query as any).forUpdate === "function") {
      query = (query as any).forUpdate();
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching bill", error));
    if (!data) return undefined;

    // Fetch bill items, branches, payments, and gate passes.
    // In transaction mode (single PoolClient), execute sequentially to avoid socket pipeline warnings;
    // in Supabase mode, execute in parallel to minimize network latency.
    let items: any[] = [];
    let branches: any[] = [];
    let payments: any[] = [];
    let gatePasses: any[] = [];

    if (this.executorOverride) {
      items = (await this.supabase.from("bill_items").select("*").eq("bill_id", id).order("position", { ascending: true })).data || [];
      branches = (await this.supabase.from("bill_branches").select("*").eq("bill_id", id).order("section_order", { ascending: true })).data || [];
      payments = (await this.supabase.from("payments").select("*").eq("bill_id", id).eq("is_reversed", false)).data || [];
      gatePasses = (await this.supabase.from("gate_passes").select("id").eq("bill_id", id)).data || [];
    } else {
      const results = await Promise.all([
        this.supabase.from("bill_items").select("*").eq("bill_id", id).order("position", { ascending: true }),
        this.supabase.from("bill_branches").select("*").eq("bill_id", id).order("section_order", { ascending: true }),
        this.supabase.from("payments").select("*").eq("bill_id", id).eq("is_reversed", false),
        this.supabase.from("gate_passes").select("id").eq("bill_id", id),
      ]);
      items = results[0].data || [];
      branches = results[1].data || [];
      payments = results[2].data || [];
      gatePasses = results[3].data || [];
    }

    let totalReturnedGood = 0;
    let totalDamaged = 0;
    let totalMissing = 0;
    const gpIds = (gatePasses || []).map((gp) => gp.id);
    let totalDispatchedFromGps = 0;
    let totalReturnedFromGps = 0;
    let totalDamagedFromGps = 0;
    let totalMissingFromGps = 0;
    // Returned / damaged / missing pieces per item, as recorded on the gate passes
    const recordedByProduct = new Map<string, ReturnCounts>();
    if (gpIds.length > 0) {
      const { data: allGpi } = await this.supabase
        .from("gate_pass_items")
        .select("product_id, quantity_dispatched, quantity_returned, quantity_damaged, quantity_missing")
        .in("gate_pass_id", gpIds);
      for (const gpi of allGpi || []) {
        totalDispatchedFromGps += Number(gpi.quantity_dispatched || 0);
        totalReturnedFromGps += Number(gpi.quantity_returned || 0);
        totalDamagedFromGps += Number(gpi.quantity_damaged || 0);
        totalMissingFromGps += Number(gpi.quantity_missing || 0);
        if (gpi.product_id) {
          const cur = recordedByProduct.get(gpi.product_id) || { good: 0, damaged: 0, missing: 0 };
          cur.good += Number(gpi.quantity_returned || 0);
          cur.damaged += Number(gpi.quantity_damaged || 0);
          cur.missing += Number(gpi.quantity_missing || 0);
          recordedByProduct.set(gpi.product_id, cur);
        }
      }

      let totalReturnedFromReturns = 0;
      let totalDamagedFromReturns = 0;
      let totalMissingFromReturns = 0;

      const { data: returnsData } = await this.supabase
        .from("returns")
        .select("*")
        .in("gate_pass_id", gpIds);

      // Charges are not added up from the returns: each return row stores the bill's running total,
      // so adding them counted a charge once per later return. They come from the damage/missing records below.
      for (const ret of returnsData || []) {
        let hasItemQuantities = false;
        const { data: retItems } = await this.supabase
          .from("return_items")
          .select("*")
          .eq("return_id", ret.id);

        for (const ri of retItems || []) {
          totalReturnedFromReturns += Number(ri.quantity_returned_good || 0);
          totalDamagedFromReturns += Number(ri.quantity_damaged || 0);
          totalMissingFromReturns += Number(ri.quantity_missing || 0);
          hasItemQuantities = true;
        }

        if (ret.notes) {
          try {
            const parsed = JSON.parse(ret.notes);
            if (!hasItemQuantities) {
              if (parsed.totalReturnedGood) totalReturnedFromReturns += Number(parsed.totalReturnedGood);
              if (parsed.totalDamaged) totalDamagedFromReturns += Number(parsed.totalDamaged);
              if (parsed.totalMissing) totalMissingFromReturns += Number(parsed.totalMissing);
            }
          } catch {
            // Not JSON
          }
        }
      }

      totalReturnedGood = Math.max(totalReturnedFromGps, totalReturnedFromReturns);
      totalDamaged = Math.max(totalDamagedFromGps, totalDamagedFromReturns);
      totalMissing = Math.max(totalMissingFromGps, totalMissingFromReturns);
    }

    const mappedItems = (items || []).map(mapBillItemFromRow);
    const bill = mapBillFromRow(data, mappedItems);
    bill.payments = (payments || []).map(mapPaymentFromRow);

    const isDispatched = gpIds.length > 0;
    // Nothing has left the godown yet, so nothing can have come back
    const notYetSent = !isDispatched && ["", "ACTIVE", "ISSUED", "DRAFT"].includes(String(bill.status || "").toUpperCase());

    if (isDispatched) {
      // The gate passes hold the real return counts and the damage/missing records hold the charge decisions.
      // Older copies saved inside the bill lines (for example by an autosave before a return) are replaced,
      // so the bill page, Make Bill, the printed bill and Finish all see the same figures.
      bill.totalReturnedGood = totalReturnedGood;
      bill.totalDamaged = totalDamaged;
      bill.totalMissing = totalMissing;
      if (bill.documentLines && bill.documentLines.length > 0) {
        bill.documentLines = applyRecordedReturnsToLines(bill.documentLines, recordedByProduct, bill.incidents);
      }
      applyRecordedReturnsToLines(mappedItems, recordedByProduct, bill.incidents).forEach((it, i) => Object.assign(mappedItems[i], it));
      if (!bill.incidents || bill.incidents.length === 0) {
        bill.incidents = this.incidentsFromLines(id, bill, bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : mappedItems);
      }
    } else if (notYetSent) {
      // Clear return counts an earlier screen saved by mistake before the goods went out
      const clear = <T extends { entryType?: string }>(l: T): T =>
        l.entryType === "note"
          ? l
          : {
              ...l,
              quantityReturnedGood: 0,
              returnedGoodQuantity: 0,
              quantityDamaged: 0,
              quantityMissing: 0,
              quantityPhysicallyReturned: 0,
              damageChargeDecision: "NO_CHARGE",
              damageChargeAmount: 0,
              missingChargeDecision: "NO_CHARGE",
              missingChargeAmount: 0,
            };
      if (bill.documentLines && bill.documentLines.length > 0) bill.documentLines = bill.documentLines.map(clear);
      mappedItems.forEach((it, i) => Object.assign(mappedItems[i], clear(it)));
      bill.totalReturnedGood = 0;
      bill.totalDamaged = 0;
      bill.totalMissing = 0;
      bill.incidents = [];
    }

    // Damage and missing charges, counted once from the damage/missing records
    if (bill.incidents && bill.incidents.length > 0) {
      const charges = chargesFromIncidents(bill.incidents);
      bill.approvedDamageCharges = charges.damage;
      bill.approvedMissingCharges = charges.missing;
    }

    // Older bills returned without gate passes: their returns live only in the bill lines
    if (!isDispatched && !notYetSent && bill.documentLines && Array.isArray(bill.documentLines) && bill.documentLines.length > 0) {
      let docGood = 0;
      let docDamaged = 0;
      let docMissing = 0;
      let docApprovedDamages = 0;
      let docApprovedMissing = 0;
      const docIncidents: DamageMissingIncident[] = [];

      for (const line of bill.documentLines) {
        if (line.entryType === "note") continue;
        const lineDamaged = Math.max(0, Number(line.quantityDamaged || 0));
        const lineMissing = Math.max(0, Number(line.quantityMissing || 0));
        const lineGood = Math.max(0, Number(line.quantityReturnedGood ?? line.returnedGoodQuantity ?? 0));

        docGood += lineGood;
        docDamaged += lineDamaged;
        docMissing += lineMissing;

        if (lineDamaged > 0) {
          const status = line.damageChargeDecision || "PENDING_DECISION";
          const amt = status === "ADD_CHARGE" ? Number(line.damageChargeAmount || 0) : 0;
          docApprovedDamages += amt;
          docIncidents.push({
            id: `inc-dam-${line.id || line.productId}`,
            billId: id,
            productId: line.productId,
            productName: line.itemName || "Rental Product",
            quantityAffected: lineDamaged,
            type: "DAMAGED",
            description: line.damageNotes || line.notes || "Damaged during rental",
            inspectionDate: bill.actualReturnDate || bill.updatedAt?.split("T")[0] || indiaToday(),
            proposedCharge: Number(line.damageChargeAmount || 0),
            finalApprovedCharge: amt,
            chargeApprovalStatus: status,
          });
        }

        if (lineMissing > 0) {
          const status = line.missingChargeDecision || "PENDING_DECISION";
          const amt = status === "ADD_CHARGE" ? Number(line.missingChargeAmount || 0) : 0;
          docApprovedMissing += amt;
          docIncidents.push({
            id: `inc-mis-${line.id || line.productId}`,
            billId: id,
            productId: line.productId,
            productName: line.itemName || "Rental Product",
            quantityAffected: lineMissing,
            type: "MISSING",
            description: line.missingNotes || line.notes || "Missing during rental",
            inspectionDate: bill.actualReturnDate || bill.updatedAt?.split("T")[0] || indiaToday(),
            proposedCharge: Number(line.missingChargeAmount || 0),
            finalApprovedCharge: amt,
            chargeApprovalStatus: status,
          });
        }
      }

      if (docGood > 0) bill.totalReturnedGood = docGood;
      if (docDamaged > 0) bill.totalDamaged = docDamaged;
      if (docMissing > 0) bill.totalMissing = docMissing;
      if (docApprovedDamages > 0 && !(bill.approvedDamageCharges > 0)) bill.approvedDamageCharges = docApprovedDamages;
      if (docApprovedMissing > 0 && !(bill.approvedMissingCharges > 0)) bill.approvedMissingCharges = docApprovedMissing;
      if (!bill.incidents || bill.incidents.length === 0) bill.incidents = docIncidents;

      // Ensure bill.items (mappedItems) reflects saved return quantities from documentLines
      const docLineMap = new Map<string, any>();
      for (const dl of bill.documentLines) {
        if (dl.id) docLineMap.set(dl.id, dl);
        if (dl.productId) docLineMap.set(`prod-${dl.productId}`, dl);
      }
      for (const it of mappedItems) {
        const matchingDoc = docLineMap.get(it.id) || (it.productId ? docLineMap.get(`prod-${it.productId}`) : undefined);
        if (matchingDoc) {
          if (matchingDoc.quantityReturnedGood !== undefined) it.quantityReturnedGood = matchingDoc.quantityReturnedGood;
          if (matchingDoc.returnedGoodQuantity !== undefined) it.returnedGoodQuantity = matchingDoc.returnedGoodQuantity;
          if (matchingDoc.quantityDamaged !== undefined) it.quantityDamaged = matchingDoc.quantityDamaged;
          if (matchingDoc.quantityMissing !== undefined) it.quantityMissing = matchingDoc.quantityMissing;
          if (matchingDoc.damageChargeDecision !== undefined) it.damageChargeDecision = matchingDoc.damageChargeDecision;
          if (matchingDoc.damageChargeAmount !== undefined) it.damageChargeAmount = matchingDoc.damageChargeAmount;
          if (matchingDoc.missingChargeDecision !== undefined) it.missingChargeDecision = matchingDoc.missingChargeDecision;
          if (matchingDoc.missingChargeAmount !== undefined) it.missingChargeAmount = matchingDoc.missingChargeAmount;
          if (matchingDoc.quantityPhysicallyReturned !== undefined) it.quantityPhysicallyReturned = matchingDoc.quantityPhysicallyReturned;
        }
      }
    }

    const totalDispatched = totalDispatchedFromGps > 0
      ? totalDispatchedFromGps
      : (gpIds.length > 0 ? Number(bill.totalDispatched || 0) : 0);
    bill.totalDispatched = totalDispatched;

    if (bill.status !== "CLOSED" && bill.status !== "CANCELLED") {
      bill.status = computeBillOperationalStatus({
        currentStatus: bill.status,
        totalDispatched,
        hasGatePasses: gpIds.length > 0,
        totalReturnedGood: bill.totalReturnedGood,
        totalDamaged: bill.totalDamaged,
        totalMissing: bill.totalMissing,
        incidents: bill.incidents,
        documentLines: bill.documentLines,
      });
    }

    if (branches && branches.length > 0) {
      bill.branches = branches.map((b) => ({
        id: b.id,
        billId: b.bill_id,
        branchName: b.branch_name,
        deliveryAddress: b.delivery_address,
        sectionOrder: b.section_order,
        branchSubtotal: Number(b.branch_subtotal || 0),
        items: mappedItems.filter((it) => !it.billBranchId || it.billBranchId === b.id),
      }));
    }

    return bill;
  }

  async createBill(data: any): Promise<Bill> {
    if (this.executorOverride) {
      return this.executeCreateBill(data);
    }
    return this.withTransaction((txStore) => txStore.executeCreateBill(data));
  }

  private async executeCreateBill(data: any): Promise<Bill> {
    const company = await this.getCompany(data.companyId, { forUpdate: Boolean(this.executorOverride) });
    if (!company) throw new Error("Issuing company required");
    const dateError = getRentalDateError(data.rentalStartDate, data.rentalEndDate);
    if (dateError) throw new Error(dateError); // checked before a bill number is allocated

    const billDateForYear = data.billDate || indiaToday();
    const activeFinancialYear = data.billNumber ? null : await this.getFinancialYearForDate(billDateForYear);
    const billNumber = data.billNumber || (await this.getNextDocumentNumber(data.companyId, "INVOICE", billDateForYear));
    const billId = toValidUuid(data.id);

    const calculatedDays =
      data.rentalStartDate && data.rentalEndDate
        ? calculateRentalDays(data.rentalStartDate, data.rentalEndDate)
        : 1;
    const rentalDuration = Math.max(1, (data.rentalDays !== undefined ? Number(data.rentalDays) : calculatedDays) || 1);

    const branchItems = data.branches && Array.isArray(data.branches)
      ? data.branches.flatMap((b: any) => b.items || [])
      : [];
    const inputLines = (data.documentLines && data.documentLines.length > 0)
      ? data.documentLines
      : (data.items && data.items.length > 0)
      ? data.items
      : branchItems;

    const flatItems: BillItem[] = [];

    inputLines.forEach((it: any, itIdx: number) => {
      const isNote = it.entryType === "note" || (it.entryType !== "product" && !it.productId && (it.text || it.itemName));
      const pos = it.position !== undefined ? Number(it.position) : itIdx + 1;

      if (isNote) {
        flatItems.push({
          id: toValidUuid(it.id),
          billId,
          entryType: "note",
          position: pos,
          itemOrder: pos,
          text: it.text || it.itemName || "",
          productId: "",
          itemName: it.text || it.itemName || "Note",
          sizeSpec: "",
          quantity: 0,
          days: 0,
          unitPrice: 0,
          amount: 0,
          notes: null,
          dispatchedQuantity: 0,
          returnedGoodQuantity: 0,
          quantityReturnedGood: 0,
          quantityDamaged: 0,
          quantityMissing: 0,
          outstandingQuantity: 0,
          damageChargeDecision: "NO_CHARGE",
          damageChargeAmount: 0,
          missingChargeDecision: "NO_CHARGE",
          missingChargeAmount: 0,
        });
      } else {
        const qty = Number(it.quantity) || 1;
        const days = it.days !== undefined ? Number(it.days) : (it.rentalDurationDays !== undefined ? Number(it.rentalDurationDays) : rentalDuration);
        const unitPrice = Number(it.unitPrice ?? it.rentalRate ?? 0);
        const amount = it.amount !== undefined ? Number(it.amount) : (it.lineTotal !== undefined ? Number(it.lineTotal) : Math.round(qty * days * unitPrice * 100) / 100);

        flatItems.push({
          id: toValidUuid(it.id),
          billId,
          entryType: "product",
          position: pos,
          itemOrder: pos,
          text: null,
          productId: it.productId,
          itemName: it.itemName,
          sizeSpec: it.sizeSpec || "",
          quantity: qty,
          days,
          unitPrice,
          amount,
          notes: it.notes || null,
          dispatchedQuantity: qty,
          returnedGoodQuantity: 0,
          quantityReturnedGood: 0,
          quantityDamaged: 0,
          quantityMissing: 0,
          outstandingQuantity: qty,
          damageChargeDecision: "NO_CHARGE",
          damageChargeAmount: 0,
          missingChargeDecision: "NO_CHARGE",
          missingChargeAmount: 0,
        });
      }
    });

    const subtotal = flatItems.reduce((acc, it) => acc + (it.amount || 0), 0);
    const transport = Number(data.transportCharges || 0);
    const loading = Number(data.loadingCharges || 0);
    const labor = Number(data.laborCharges || 0);
    // Named charges typed by staff; their total is the "other charges" amount
    const extraCharges = cleanExtraCharges(data.extraCharges);
    const other = extraCharges.length > 0 ? extraChargesTotal(extraCharges) : Number(data.otherCharges || 0);
    const discount = Number(data.discountAmount || 0);

    const isInterState = isInterStateSupply(company.state, data.supplyState);

    const financials = calculateDocumentFinancials({
      taxType: company.gstType,
      itemsSubtotal: subtotal,
      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      discountAmount: discount,
      isInterState,
    });

    const initialAdvance = Number(data.advancePaid || 0);
    const balanceDue = Math.max(0, round2(financials.grandTotal - initialAdvance));

    const rentalStartDate = data.rentalStartDate || indiaToday();
    const rentalEndDate = data.rentalEndDate || indiaDateIn(rentalDuration);

    const customerId = await this.ensureCustomerId({
      customerId: data.customerId,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerAddress: data.customerAddress,
      customerGstin: data.customerGstin,
      companyId: data.companyId,
    });

    const newBill: Bill = {
      id: billId,
      billNumber,
      companyId: data.companyId,
      companySnapshot: company,
      sourceQuotationId: data.sourceQuotationId || null,
      customerId,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerAddress: data.customerAddress || "",
      customerGstin: data.customerGstin || null,
      billDate: data.billDate || indiaToday(),
      financialYearId: activeFinancialYear?.id || null,
      supplyDate: data.supplyDate || rentalStartDate,
      placeOfSupply: data.placeOfSupply || company.placeOfSupply,
      supplyState: data.supplyState || null,
      deliveryDate: data.deliveryDate || null,
      eventName: String(data.eventName || "").trim() || null,
      deliveryTime: data.deliveryTime || null,
      deliveryLocation: data.deliveryLocation || null,
      rentalStartDate,
      rentalEndDate,
      expectedReturnDate: data.expectedReturnDate || rentalEndDate,
      rentalDays: rentalDuration,
      rentalDuration,
      rentalBillingUnit: data.rentalBillingUnit || "PER_DAY",
      originalRentalDuration: rentalDuration,
      agreedRentalRate: Number(data.agreedRentalRate || 0),
      lateReturnPolicy: data.lateReturnPolicy || "DAILY_RATE",
      status: (data.status as any) || "ISSUED",
      taxType: company.gstType,
      subtotal: financials.subtotal,

      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      extraCharges,
      discountAmount: discount,
      taxableAmount: financials.taxableAmount,
      cgstRate: financials.cgstRate,
      cgstAmount: financials.cgstAmount,
      sgstRate: financials.sgstRate,
      sgstAmount: financials.sgstAmount,
      igstRate: financials.igstRate,
      igstAmount: financials.igstAmount,
      totalTax: financials.totalTax,
      originalGrandTotal: financials.grandTotal,
      grandTotal: financials.grandTotal,
      advancePaid: 0,
      advanceAmount: 0,
      securityDepositHeld: Number(data.securityDepositHeld || 0),
      amountPaid: 0,
      paidAmount: 0,
      balanceDue: financials.grandTotal,
      amountInWords: numberToIndianWords(financials.grandTotal),
      paymentStatus: "UNPAID",
      notes: data.notes || null,
      termsAndConditions: data.termsAndConditions || company.termsAndConditions,
      documentLines: flatItems.map((it, lineIdx) => ({
        id: it.id,
        entryType: it.entryType || "product",
        position: it.position || it.itemOrder,
        text: it.text || (it.entryType === "note" ? it.itemName : undefined),
        productId: it.productId,
        itemName: it.itemName,
        sizeSpec: it.sizeSpec,
        quantity: it.quantity,
        days: it.days,
        unitPrice: it.unitPrice,
        amount: it.amount,
        notes: it.notes,
        // Hall / room typed for this item (kept with the line so it reaches the bill, PDF and gate pass)
        deliveryLocation: (inputLines[lineIdx] as any)?.deliveryLocation || null,
      })),
      items: flatItems,
      createdBy: data.actor?.name || "System",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapBillToRow(newBill);
    const { data: inserted, error } = await this.supabase
      .from("bills")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating bill", error));

    // Insert bill branches and bill items
    const branchesToInsert = (data.branches && Array.isArray(data.branches) && data.branches.length > 0)
      ? data.branches
      : [
          {
            branchName: "Main Branch",
            branchAddress: data.customerAddress || "Tamil Nadu",
            items: flatItems,
          },
        ];

    const createdBranches: BillBranch[] = [];

    for (let bIdx = 0; bIdx < branchesToInsert.length; bIdx++) {
      const b = branchesToInsert[bIdx];
      const branchId = toValidUuid(b.id);
      const bItems = b.items && b.items.length > 0 ? b.items : flatItems;
      const bSubtotal = bItems.reduce((acc: number, it: any) => acc + (Number(it.amount || it.lineTotal) || 0), 0);

      const { error: branchErr } = await this.supabase.from("bill_branches").insert({
        id: branchId,
        bill_id: billId,
        customer_branch_id: b.customerBranchId || null,
        branch_name: b.branchName || "Main Branch",
        delivery_address: b.branchAddress || data.customerAddress || "Tamil Nadu",
        section_order: bIdx + 1,
        branch_subtotal: bSubtotal || financials.subtotal,
        created_at: new Date().toISOString(),
      });
      if (branchErr) throw new Error(friendlyDbError("inserting bill branch", branchErr));

      const branchBillItems: BillItem[] = [];

      const itemRows = bItems.map((it: any, itIdx: number) => {
        const qty = it.entryType === "note" ? 0 : Number(it.quantity) || 1; // note lines carry no quantity (they must never be dispatched)
        const days = it.days !== undefined ? Number(it.days) : (it.rentalDurationDays !== undefined ? Number(it.rentalDurationDays) : rentalDuration);
        const unitPrice = Number(it.unitPrice ?? it.rentalRate ?? 0);
        const amount = it.amount !== undefined ? Number(it.amount) : (it.lineTotal !== undefined ? Number(it.lineTotal) : Math.round(qty * days * unitPrice * 100) / 100);

        const bItem: BillItem = {
          id: toValidUuid(it.id),
          billId,
          billBranchId: branchId,
          entryType: it.entryType || "product",
          position: it.position !== undefined ? Number(it.position) : itIdx + 1,
          text: it.text || null,
          productId: it.productId || null,
          itemName: it.itemName,
          sizeSpec: it.sizeSpec || null,
          quantity: qty,
          days,
          unitPrice,
          amount,
          itemOrder: it.itemOrder !== undefined ? Number(it.itemOrder) : itIdx + 1,
          notes: it.notes || null,
          dispatchedQuantity: qty,
          returnedGoodQuantity: 0,
          quantityReturnedGood: 0,
          quantityDamaged: 0,
          quantityMissing: 0,
          outstandingQuantity: qty,
          damageChargeDecision: "NO_CHARGE",
          damageChargeAmount: 0,
          missingChargeDecision: "NO_CHARGE",
          missingChargeAmount: 0,
        };
        branchBillItems.push(bItem);

        return {
          id: bItem.id,
          bill_id: billId,
          bill_branch_id: branchId,
          entry_type: bItem.entryType,
          position: bItem.position,
          text: bItem.text,
          product_id: bItem.productId,
          item_name: bItem.itemName,
          size_spec: bItem.sizeSpec,
          quantity: bItem.quantity,
          days: bItem.days,
          unit_price: bItem.unitPrice,
          amount: bItem.amount,
          item_order: bItem.itemOrder,
          notes: bItem.notes,
          quantity_physically_returned: 0,
          created_at: new Date().toISOString(),
        };
      });

      if (itemRows.length > 0) {
        const { error: itemErr } = await this.supabase.from("bill_items").insert(itemRows);
        if (itemErr) throw new Error(friendlyDbError("inserting bill items", itemErr));
      }

      createdBranches.push({
        id: branchId,
        billId,
        branchName: b.branchName || "Main Branch",
        deliveryAddress: b.branchAddress || data.customerAddress || "Tamil Nadu",
        sectionOrder: bIdx + 1,
        branchSubtotal: bSubtotal || financials.subtotal,
        items: branchBillItems,
      });
    }

    // Record advance payment if present
    if (initialAdvance > 0) {
      await this.recordPayment({
        billId,
        companyId: newBill.companyId,
        customerId: newBill.customerId,
        customerName: newBill.customerName,
        paymentType: "ADVANCE",
        amount: initialAdvance,
        paymentDate: newBill.billDate,
        paymentMethod: data.paymentMethod || "CASH",
        paymentNumber: data.paymentNumber,
        referenceNumber: `Advance for Bill ${newBill.billNumber}`,
        notes: `Initial advance recorded on bill creation`,
        actor: data.actor,
      });
    }

    const result = mapBillFromRow(inserted, flatItems);
    result.branches = createdBranches;
    if (initialAdvance > 0) {
      result.advancePaid = initialAdvance;
      result.advanceAmount = initialAdvance;
      result.balanceDue = balanceDue;
      result.paymentStatus = initialAdvance >= financials.grandTotal ? "FULLY_PAID" : "PARTIALLY_PAID";
    }

    if (!data.sourceQuotationId) {
      try {
        const resolvedActor = this.resolveActor(data.actor);
        await this.recordAuditLog({
          entityType: "BILL",
          entityId: result.id,
          entityNumber: result.billNumber,
          customerName: result.customerName,
          action: "BILL_CREATED",
          actionLabel: "Direct Bill Created",
          actor: resolvedActor,
          details: {
            summary: `Direct rental bill #${result.billNumber} created for ${result.customerName} by ${resolvedActor.name} (${resolvedActor.role})`,
            grandTotal: result.grandTotal,
            advancePaid: initialAdvance,
            rentalDays: result.rentalDays,
            itemsCount: flatItems.length,
          },
        });
      } catch (auditErr) {
        console.error("[createBill] Failed to record direct bill audit log:", auditErr);
        if (this.executorOverride) {
          throw auditErr;
        }
      }
    }

    return result;
  }

  async convertQuotationToBill(quoteId: string, customData?: any, opts?: any): Promise<Bill> {
    if (this.executorOverride) {
      return this.executeConvertQuotationToBill(quoteId, customData, opts);
    }
    return this.withTransaction((txStore) =>
      txStore.executeConvertQuotationToBill(quoteId, customData, opts)
    );
  }

  private async executeConvertQuotationToBill(quoteId: string, customData?: any, opts?: any): Promise<Bill> {
    // 1. Lock the quotation row using a transaction-scoped SELECT ... FOR UPDATE
    const quote = await this.getQuotation(quoteId, {
      forUpdate: Boolean(this.executorOverride),
    });
    if (!quote) throw new Error(`Quotation ${quoteId} not found`);

    // 2. Re-read and validate its current status after acquiring the lock
    if (quote.status === "CONVERTED" || quote.convertedBillId) {
      throw new Error(`Quotation ${quote.quotationNumber} is already converted.`);
    }

    if (quote.status === "CANCELLED") {
      throw new Error(`Quotation ${quote.quotationNumber} is cancelled and cannot be converted.`);
    }

    // Quotation and bill are kept apart: only a quotation the customer has OK'd becomes a bill.
    if (quote.status !== "ACCEPTED") {
      throw new Error(
        quote.status === "REJECTED"
          ? `The customer said no to quotation ${quote.quotationNumber}. Mark it as OK'd first if they have agreed now.`
          : `The customer has not OK'd quotation ${quote.quotationNumber} yet. Press "Customer OK'd" first, then make the bill.`
      );
    }

    const company = await this.getCompany(quote.companyId);
    if (!company) throw new Error("Company not found");

    // 3. A bill normally reuses the quotation's section and line ids. If an earlier bill from this quotation was
    //    cancelled, those ids are taken, so give this bill fresh ones (the same new id everywhere an old one appeared).
    const quoteLines = (quote.documentLines && quote.documentLines.length > 0) ? quote.documentLines : (quote.items || []);
    let billBranches: any = quote.branches;
    let billLines: any[] = quoteLines;
    const { data: earlierBills, error: earlierErr } = await this.supabase
      .from("bills")
      .select("id")
      .eq("source_quotation_id", quote.id)
      .limit(1);
    if (earlierErr) throw new Error(friendlyDbError("checking earlier bills", earlierErr));
    if ((earlierBills || []).length > 0) {
      const fresh = new Map<string, string>();
      const remap = (id?: string | null) => {
        if (!id) return id;
        if (!fresh.has(id)) fresh.set(id, crypto.randomUUID());
        return fresh.get(id);
      };
      billBranches = Array.isArray(quote.branches)
        ? quote.branches.map((b: any) => ({
            ...b,
            id: remap(b.id),
            items: Array.isArray(b.items) ? b.items.map((it: any) => ({ ...it, id: remap(it.id) })) : b.items,
          }))
        : quote.branches;
      billLines = quoteLines.map((l: any) => ({ ...l, id: remap(l.id) }));
    }

    // 4. Create the bill and all dependent records through the existing transactional bill-creation implementation
    const bill = await this.createBill({
      companyId: quote.companyId,
      customerId: quote.customerId,
      customerName: quote.customerName,
      customerPhone: quote.customerPhone,
      customerAddress: quote.customerAddress,
      customerGstin: quote.customerGstin,
      rentalStartDate: quote.rentalStartDate,
      rentalEndDate: quote.rentalEndDate,
      rentalDays: quote.rentalDays,
      branches: billBranches,
      documentLines: billLines,
      transportCharges: quote.transportCharges,
      loadingCharges: quote.loadingCharges,
      laborCharges: quote.laborCharges,
      otherCharges: quote.otherCharges,
      extraCharges: quote.extraCharges || [],
      discountAmount: quote.discountAmount,
      // Only money actually paid. The quotation's "advance to ask for" is not a payment.
      advancePaid: opts?.advancePaid !== undefined ? Number(opts.advancePaid) || 0 : (opts?.advanceAmount !== undefined ? Number(opts.advanceAmount) || 0 : 0),
      paymentMethod: opts?.paymentMethod || "CASH",
      notes: quote.notes,
      placeOfSupply: quote.placeOfSupply,
      supplyState: quote.supplyState || null,
      deliveryDate: quote.deliveryDate || null,
      eventName: quote.eventName || null,
      deliveryTime: quote.deliveryTime || null,
      deliveryLocation: quote.deliveryLocation || null,
      sourceQuotationId: quote.id,
      actor: opts?.actor,
      ...customData,
    });

    // 5. Update quotation status to CONVERTED
    await this.updateQuotation(quoteId, {
      status: "CONVERTED",
      convertedBillId: bill.id,
      convertedBillNumber: bill.billNumber,
      convertedAt: new Date().toISOString(),
    });

    // 6. Write required audit records
    try {
      const resolvedActor = this.resolveActor(opts?.actor);
      // 1. Audit event on Quotation
      await this.recordAuditLog({
        entityType: "QUOTATION",
        entityId: quote.id,
        entityNumber: quote.quotationNumber,
        customerName: quote.customerName,
        action: "QUOTATION_CONVERTED",
        actionLabel: "Quotation Converted to Bill",
        actor: resolvedActor,
        details: {
          summary: `Quotation #${quote.quotationNumber} converted to Bill #${bill.billNumber} by ${resolvedActor.name} (${resolvedActor.role})`,
          convertedBillId: bill.id,
          convertedBillNumber: bill.billNumber,
          advancePaid: opts?.advancePaid || 0,
        },
      });

      // 2. Audit event on Bill
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_CREATED_FROM_QUOTE",
        actionLabel: "Bill Created from Quotation",
        actor: resolvedActor,
        details: {
          summary: `Bill #${bill.billNumber} created from Quotation #${quote.quotationNumber} by ${resolvedActor.name} (${resolvedActor.role})`,
          sourceQuotationId: quote.id,
          sourceQuotationNumber: quote.quotationNumber,
          grandTotal: bill.grandTotal,
          advancePaid: opts?.advancePaid || 0,
        },
      });
    } catch (auditErr) {
      console.error("[convertQuotationToBill] Failed to record conversion audit logs:", auditErr);
      if (this.executorOverride) {
        throw auditErr;
      }
    }

    return bill;
  }

  async updateBill(id: string, updates: Partial<Bill>, actor?: any): Promise<Bill> {
    const row = mapBillToRow({ ...updates, updatedAt: new Date().toISOString() });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("bills")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating bill", error));
    const mapped = mapBillFromRow(updated);
    if (updates.status !== undefined) mapped.status = updates.status;
    if (updates.additionalRentalCharges !== undefined) mapped.additionalRentalCharges = updates.additionalRentalCharges;
    if (updates.additionalRentalDays !== undefined) mapped.additionalRentalDays = updates.additionalRentalDays;
    if (updates.expectedReturnDate !== undefined) mapped.expectedReturnDate = updates.expectedReturnDate;
    if (updates.rentalDuration !== undefined) mapped.rentalDuration = updates.rentalDuration;
    if (updates.amendments !== undefined) mapped.amendments = updates.amendments;
    if (updates.incidents !== undefined) mapped.incidents = updates.incidents;
    if (updates.totalReturnedGood !== undefined) mapped.totalReturnedGood = updates.totalReturnedGood;
    if (updates.totalDamaged !== undefined) mapped.totalDamaged = updates.totalDamaged;
    if (updates.totalMissing !== undefined) mapped.totalMissing = updates.totalMissing;
    if (updates.approvedDamageCharges !== undefined) mapped.approvedDamageCharges = updates.approvedDamageCharges;
    if (updates.approvedMissingCharges !== undefined) mapped.approvedMissingCharges = updates.approvedMissingCharges;
    if (updates.documentLines !== undefined) mapped.documentLines = updates.documentLines;
    return mapped;
  }

  async saveBillWorkspaceChanges(billId: string, payload: any, actorId?: any): Promise<Bill> {
    if (this.executorOverride) {
      return this.executeSaveBillWorkspaceChanges(billId, payload, actorId);
    }
    return this.withTransaction((txStore) => txStore.executeSaveBillWorkspaceChanges(billId, payload, actorId));
  }

  private async executeSaveBillWorkspaceChanges(billId: string, payload: any, actorId?: any): Promise<Bill> {
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
    if (!bill) throw new Error(`Bill ${billId} not found`);

    if (bill.status === "CLOSED") {
      throw new Error("This bill is finished, so it cannot be changed. Open it again first.");
    }
    if (bill.status === "CANCELLED") {
      throw new Error("This bill is cancelled, so it cannot be changed.");
    }

    const updates: Partial<Bill> = {};
    if (payload.notes !== undefined) updates.notes = payload.notes;
    // The return date is set when returned goods are saved, not by this autosave (it used to save today's date
    // before the goods had even left, and that date was then used for the real return)
    // The bill page's "Place of Supply" box: keep both columns in step (printed header + gate pass / alerts).
    if (payload.deliveryLocation) {
      updates.placeOfSupply = payload.deliveryLocation;
      updates.deliveryLocation = payload.deliveryLocation;
    }
    // The bill page's "Event name" and "Delivery date" boxes (these were sent but never saved, so they snapped back)
    if (payload.eventName !== undefined) updates.eventName = String(payload.eventName || "").trim() || null;
    if (payload.deliveryDate !== undefined) {
      const d = String(payload.deliveryDate || "").trim();
      if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error("Delivery date is not a valid date.");
      updates.deliveryDate = d || null;
    }

    const rawLines = payload.documentLines || payload.items;
    if (Array.isArray(rawLines)) {
      // Map previous lines to calculate idempotent stock delta
      const prevLinesMap = new Map<string, any>();
      for (const pl of (bill.documentLines || [])) {
        if (pl.id) prevLinesMap.set(pl.id, pl);
        if (pl.productId) prevLinesMap.set(`prod-${pl.productId}`, pl);
      }

      // Once goods have left on a gate pass, physical return quantities are owned by the formal return recording
      // (gate pass items). This workspace save then only applies decisions, charges and notes, using the recorded
      // quantities, and never moves stock.
      const { data: billGatePasses } = await this.supabase.from("gate_passes").select("id").eq("bill_id", billId);
      const dispatchedBill = Boolean(billGatePasses && billGatePasses.length > 0);
      const recordedByProduct = new Map<string, ReturnCounts>();
      if (dispatchedBill) {
        const { data: gpItemRows } = await this.supabase
          .from("gate_pass_items")
          .select("product_id, quantity_returned, quantity_damaged, quantity_missing")
          .in("gate_pass_id", (billGatePasses as any[]).map((g) => g.id));
        for (const r of gpItemRows || []) {
          if (!r.product_id) continue;
          const cur = recordedByProduct.get(r.product_id) || { good: 0, damaged: 0, missing: 0 };
          cur.good += Number(r.quantity_returned || 0);
          cur.damaged += Number(r.quantity_damaged || 0);
          cur.missing += Number(r.quantity_missing || 0);
          recordedByProduct.set(r.product_id, cur);
        }
      }

      let totalGood = 0;
      let totalDamaged = 0;
      let totalMissing = 0;
      let approvedDamages = 0;
      let approvedMissing = 0;

      const verifiedLines: any[] = [];
      const incidents: DamageMissingIncident[] = [];
      // Recorded counts shared over the lines, so an item on two lines is not counted twice
      const recordedPerLine = dispatchedBill ? allocateRecordedReturns(rawLines, recordedByProduct) : [];
      let lineIndex = -1;

      for (const raw of rawLines) {
        lineIndex++;
        if (raw.entryType === "note") {
          verifiedLines.push({
            ...raw,
            quantity: 0,
            quantityPhysicallyReturned: 0,
            quantityReturnedGood: 0,
            quantityDamaged: 0,
            quantityMissing: 0,
          });
          continue;
        }

        const dispatched = Math.max(0, Number(raw.quantity || 0));
        let damaged = Math.max(0, Number(raw.quantityDamaged ?? raw.damaged ?? 0));
        let missing = Math.max(0, Number(raw.quantityMissing ?? raw.missing ?? 0));

        // Validation rule: Never allow negative quantities or total of damaged + missing greater than dispatched
        if (damaged + missing > dispatched) {
          if (damaged > dispatched) damaged = dispatched;
          if (damaged + missing > dispatched) missing = Math.max(0, dispatched - damaged);
        }

        // Return counts are never taken from this screen. Before the goods go out nothing can have come back
        // (counting them here used to add stock that never left); after that, the saved returns are the counts.
        let returnedGood = 0;
        let physicalReturned = 0;
        damaged = 0;
        missing = 0;
        if (dispatchedBill && raw.productId) {
          const rec = recordedPerLine[lineIndex] || { good: 0, damaged: 0, missing: 0 };
          damaged = rec.damaged;
          missing = rec.missing;
          returnedGood = rec.good;
          physicalReturned = rec.good + rec.damaged;
        }

        totalGood += returnedGood;
        totalDamaged += damaged;
        totalMissing += missing;

        // "Charge customer" with no amount typed yet is still undecided, so the bill cannot be finished at ₹0 by mistake
        const chargeOrPending = (decision: IncidentChargeStatus | undefined, amount: unknown): IncidentChargeStatus =>
          decision === "ADD_CHARGE" && !(Number(amount) > 0) ? "PENDING_DECISION" : decision || "PENDING_DECISION";
        const damageDecision: IncidentChargeStatus =
          damaged > 0
            ? chargeOrPending(raw.damageChargeDecision, raw.damageChargeAmount)
            : "NO_CHARGE";
        const damageAmount =
          damaged > 0 && damageDecision === "ADD_CHARGE"
            ? Math.max(0, Number(raw.damageChargeAmount || 0))
            : 0;

        const missingDecision: IncidentChargeStatus =
          missing > 0
            ? chargeOrPending(raw.missingChargeDecision, raw.missingChargeAmount)
            : "NO_CHARGE";
        const missingAmount =
          missing > 0 && missingDecision === "ADD_CHARGE"
            ? Math.max(0, Number(raw.missingChargeAmount || 0))
            : 0;

        approvedDamages += damageAmount;
        approvedMissing += missingAmount;

        if (damaged > 0) {
          incidents.push({
            id: `inc-dam-${raw.id || raw.productId}`,
            billId,
            productId: raw.productId,
            productName: raw.itemName || "Rental Product",
            quantityAffected: damaged,
            type: "DAMAGED",
            description: raw.damageNotes || raw.notes || "Damaged during rental",
            inspectionDate: payload.actualReturnDate || indiaToday(),
            proposedCharge: Number(raw.damageChargeAmount || 0),
            finalApprovedCharge: damageAmount,
            chargeApprovalStatus: damageDecision,
          });
        }

        if (missing > 0) {
          incidents.push({
            id: `inc-mis-${raw.id || raw.productId}`,
            billId,
            productId: raw.productId,
            productName: raw.itemName || "Rental Product",
            quantityAffected: missing,
            type: "MISSING",
            description: raw.missingNotes || raw.notes || "Missing during rental",
            inspectionDate: payload.actualReturnDate || indiaToday(),
            proposedCharge: Number(raw.missingChargeAmount || 0),
            finalApprovedCharge: missingAmount,
            chargeApprovalStatus: missingDecision,
          });
        }

        verifiedLines.push({
          ...raw,
          quantity: dispatched,
          quantityPhysicallyReturned: physicalReturned,
          quantityReturnedGood: returnedGood,
          returnedGoodQuantity: returnedGood,
          quantityDamaged: damaged,
          quantityMissing: missing,
          damageChargeDecision: damageDecision,
          damageChargeAmount: damageAmount,
          missingChargeDecision: missingDecision,
          missingChargeAmount: missingAmount,
        });
      }

      // Update bill_items table concurrently
      const billItemUpdates = verifiedLines
        .filter((vl) => vl.id && vl.entryType !== "note")
        .map((vl) =>
          this.supabase
            .from("bill_items")
            .update({
              quantity_physically_returned: vl.quantityPhysicallyReturned,
              notes: vl.notes || vl.damageNotes || vl.missingNotes || null,
            })
            .eq("id", vl.id)
        );
      if (billItemUpdates.length > 0) {
        await Promise.all(billItemUpdates);
      }

      updates.documentLines = verifiedLines;
      bill.documentLines = verifiedLines;
      bill.totalReturnedGood = totalGood;
      bill.totalDamaged = totalDamaged;
      bill.totalMissing = totalMissing;
      bill.approvedDamageCharges = approvedDamages;
      bill.approvedMissingCharges = approvedMissing;
      bill.incidents = incidents;

      const hasPendingIncidents = incidents.some((i) => i.chargeApprovalStatus === "PENDING_DECISION");
      if (dispatchedBill) {
        const totalDispatched = Number(bill.totalDispatched || 0);
        const totalAccounted = totalGood + totalDamaged + totalMissing;
        if (totalDispatched > 0 && totalAccounted >= totalDispatched) {
          updates.status = hasPendingIncidents ? "RETURN_INSPECTION" : "PENDING_SETTLEMENT";
        } else if (totalAccounted > 0) {
          updates.status = "PARTIALLY_RETURNED";
        }
      }
      bill.status = updates.status || bill.status;

      if (payload.additionalRentalCharges !== undefined) {
        bill.additionalRentalCharges = Number(payload.additionalRentalCharges);
        updates.additionalRentalCharges = bill.additionalRentalCharges;
      }

      const payments = bill.payments && bill.payments.length > 0 ? bill.payments : await this.getPayments(billId);
      this.recalculateBillFinancials(bill, payments);

      updates.grandTotal = bill.grandTotal;
      updates.balanceDue = bill.balanceDue;
      updates.amountInWords = bill.amountInWords;
      updates.paymentStatus = bill.paymentStatus;
      updates.customerCredit = bill.customerCredit;
      updates.amountPaid = bill.amountPaid;
      updates.advancePaid = bill.advancePaid;
      updates.securityDepositHeld = bill.securityDepositHeld;
      updates.originalGrandTotal = bill.originalGrandTotal;
      updates.approvedDamageCharges = approvedDamages;
      updates.approvedMissingCharges = approvedMissing;
      updates.incidents = incidents;
    } else {
      if (payload.approvedDamageCharges !== undefined) updates.approvedDamageCharges = Number(payload.approvedDamageCharges);
      if (payload.approvedMissingCharges !== undefined) updates.approvedMissingCharges = Number(payload.approvedMissingCharges);
      if (payload.additionalRentalCharges !== undefined) updates.additionalRentalCharges = Number(payload.additionalRentalCharges);
      if (payload.incidents) updates.incidents = payload.incidents;
    }

    const updated = await this.updateBill(billId, updates, actorId);
    // The saved row only knows ISSUED/PAID; the rental stage (goods out, part
    // back...) is worked out from gate passes. Keep it, or the page would go
    // back to "Send goods" after any autosave.
    if (!updates.status && bill.status) updated.status = bill.status;
    if (updates.documentLines) updated.documentLines = updates.documentLines;
    if (updates.incidents) updated.incidents = updates.incidents;
    if (updates.approvedDamageCharges !== undefined) updated.approvedDamageCharges = updates.approvedDamageCharges;
    if (updates.approvedMissingCharges !== undefined) updated.approvedMissingCharges = updates.approvedMissingCharges;
    if (updates.totalReturnedGood !== undefined) updated.totalReturnedGood = updates.totalReturnedGood;
    if (updates.totalDamaged !== undefined) updated.totalDamaged = updates.totalDamaged;
    if (updates.totalMissing !== undefined) updated.totalMissing = updates.totalMissing;

    try {
      const resolvedActor = this.resolveActor(actorId || payload.actor);
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_UPDATED",
        actionLabel: "Bill Changes Saved",
        actor: resolvedActor,
        details: {
          summary: `Bill #${bill.billNumber} modified by ${resolvedActor.name} (${resolvedActor.role})`,
          status: updates.status,
          notes: payload.notes,
          grandTotal: updated.grandTotal,
          balanceDue: updated.balanceDue,
        },
      });
    } catch (auditErr) {
      console.error("[saveBillWorkspaceChanges] Failed to record audit log:", auditErr);
      if (this.executorOverride) {
        throw auditErr;
      }
    }

    return updated;
  }

  async closeBill(billId: string, payload: any = {}, actor?: any): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error(`Bill ${billId} not found`);

    if (bill.status === "CLOSED" && bill.balanceDue === 0) {
      return bill;
    }
    if (bill.status === "CANCELLED") {
      throw new Error("This bill is cancelled, so it cannot be finished.");
    }

    // Preserve the existing decision and approval workflow for damage and missing charges.
    // Pending decisions must continue to block bill closure as intended.
    const hasPendingIncidents =
      bill.incidents?.some((i) => i.chargeApprovalStatus === "PENDING_DECISION") ||
      (bill.documentLines || []).some(
        (it) =>
          ((it.quantityDamaged || 0) > 0 && it.damageChargeDecision === "PENDING_DECISION") ||
          ((it.quantityMissing || 0) > 0 && it.missingChargeDecision === "PENDING_DECISION")
      );
    if (hasPendingIncidents) {
      throw new Error(
        "Cannot close bill: One or more damaged/missing incident items have 'Decision Pending'. All decisions must be decided (charged or waived) before closure."
      );
    }

    // Every dispatched unit must be accounted for (returned good, damaged or missing) before the bill can be closed
    const billGatePasses = await this.getGatePassesByBillId(billId);
    const hasGoodsLines = (bill.branches || []).some((b) =>
      (b.items || []).some((it) => (it.entryType || "product") !== "note" && it.productId && Number(it.quantity || 0) > 0)
    );
    if (hasGoodsLines && (billGatePasses || []).length === 0) {
      throw new Error(
        "The goods on this bill were never sent. Press \"Send goods\" first (that takes them out of stock), or cancel the bill if the order is off."
      );
    }
    const outstandingGoods: string[] = [];
    for (const gp of billGatePasses || []) {
      for (const gi of gp.items || []) {
        const outstanding =
          Number(gi.quantityDispatched || 0) -
          Number(gi.quantityReturned || 0) -
          Number(gi.quantityDamaged || 0) -
          Number(gi.quantityMissing || 0);
        if (outstanding > 0) outstandingGoods.push(`${gi.itemName} x ${outstanding}`);
      }
    }
    if (outstandingGoods.length > 0) {
      throw new Error(
        `Cannot close bill: some dispatched items are not yet accounted for (${outstandingGoods.join(", ")}). Record each as returned, damaged or missing first.`
      );
    }

    if (bill.balanceDue > 0) {
      if (!payload.paymentReceivedInFull && !payload.allowOutstandingClose && !payload.forceClose) {
        throw new Error(
          `Cannot close bill: Outstanding balance of ₹${bill.balanceDue.toFixed(2)} remains unpaid. Full payment or authorized waiver required.`
        );
      }

      if (payload.paymentReceivedInFull) {
        const receivedAmt = Number(payload.amountReceived ?? bill.balanceDue);
        if (receivedAmt < bill.balanceDue && !payload.allowOutstandingClose) {
          throw new Error(
            `Cannot close bill: Amount received (₹${receivedAmt.toFixed(2)}) is less than balance due (₹${bill.balanceDue.toFixed(2)}).`
          );
        }
        await this.recordPayment({
          companyId: bill.companyId,
          customerId: bill.customerId,
          billId: bill.id,
          amount: receivedAmt,
          paymentMethod: payload.paymentMethod || "CASH",
          paymentType: "RENTAL_PAYMENT",
          paymentDate: payload.paymentDate || undefined,
          notes: payload.paymentNotes || payload.notes || "Final settlement at bill closure",
          actor: actor || payload.actor,
        });
      }
    }

    // The closing note goes to the bill's history (below), not over the bill's own
    // notes, which print on the invoice.
    const updated = await this.updateBill(billId, { status: "CLOSED" }, actor);

    try {
      const resolvedActor = this.resolveActor(actor || payload.actor);
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_CLOSED",
        actionLabel: "Rental Bill Closed",
        actor: resolvedActor,
        details: {
          summary: `Rental bill #${bill.billNumber} closed by ${resolvedActor.name} (${resolvedActor.role})`,
          closureNotes: payload.notes || bill.notes || "Final settlement & closure",
          finalGrandTotal: bill.grandTotal,
          paymentReceivedInFull: Boolean(payload.paymentReceivedInFull),
          amountReceived: payload.amountReceived,
        },
      });
    } catch (auditErr) {
      console.error("[closeBill] Failed to record audit log:", auditErr);
    }

    return updated;
  }

  /**
   * Cancels a bill entry. Allowed only while nothing has left the godown and no money has been
   * received, so cancelling never has to undo stock or payments. A quotation the bill was made
   * from goes back to ACCEPTED so it can be transferred to a new bill entry again.
   */
  async cancelBill(billId: string, reason: string, actor?: any): Promise<Bill> {
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) throw new Error("Please enter a reason for cancelling this bill.");

    const bill = await this.getBill(billId);
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CANCELLED") throw new Error("This bill is already cancelled.");
    if (["CLOSED", "SETTLED", "PAID"].includes(bill.status)) {
      throw new Error("A finished bill cannot be cancelled.");
    }

    const gatePasses = await this.getGatePassesByBillId(billId);
    const dispatched = (gatePasses || []).reduce(
      (sum, gp) => sum + (gp.items || []).reduce((s2, gi) => s2 + Number(gi.quantityDispatched || 0), 0),
      0
    );
    if (dispatched > 0) {
      throw new Error("Goods have already been dispatched on this bill, so it cannot be cancelled. Record the returns instead.");
    }
    const received = round2(Number(bill.amountPaid || 0) + Number(bill.advancePaid || 0));
    if (received > 0) {
      throw new Error(
        `₹${received.toFixed(2)} has been received on this bill, so it cannot be cancelled. Give the money back to the customer, press "Take back" on each payment (owner or admin), then cancel.`
      );
    }
    const depositHeld = round2(Number(bill.securityDepositHeld || 0));
    if (depositHeld > 0) {
      throw new Error(
        `₹${depositHeld.toFixed(2)} security deposit is held on this bill. Give it back first (Payments → Give deposit back), then cancel the bill.`
      );
    }

    const resolvedActor = this.resolveActor(actor);
    const updated = await this.updateBill(
      billId,
      {
        status: "CANCELLED",
        cancelReason: cleanReason,
        cancelledAt: new Date().toISOString(),
        cancelledBy: resolvedActor?.name || null,
      },
      actor
    );

    if (bill.sourceQuotationId) {
      const { error: quoteError } = await this.supabase
        .from("quotations")
        .update({
          status: "ACCEPTED",
          converted_bill_id: null,
          converted_bill_number: null,
          converted_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", bill.sourceQuotationId);
      if (quoteError) console.error("[cancelBill] Could not reopen source quotation:", quoteError);
    }

    try {
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_CANCELLED",
        actionLabel: "Bill Entry Cancelled",
        actor: resolvedActor,
        details: {
          summary: `Bill #${bill.billNumber} cancelled by ${resolvedActor.name} (${resolvedActor.role})`,
          reason: cleanReason,
          grandTotal: bill.grandTotal,
        },
      });
    } catch (auditErr) {
      console.error("[cancelBill] Failed to record audit log:", auditErr);
    }

    return updated;
  }

  async reopenBill(billId: string, reason?: string, actor?: any): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error("Bill not found.");
    if (bill.status !== "CLOSED") {
      throw new Error(
        bill.status === "CANCELLED"
          ? "A cancelled bill cannot be opened again. Make a new bill instead."
          : "Only a finished bill can be opened again."
      );
    }
    const updated = await this.updateBill(billId, { status: "ISSUED" }, actor);
    if (bill) {
      try {
        const resolvedActor = this.resolveActor(actor);
        await this.recordAuditLog({
          entityType: "BILL",
          entityId: bill.id,
          entityNumber: bill.billNumber,
          customerName: bill.customerName,
          action: "BILL_REOPENED",
          actionLabel: "Rental Bill Reopened",
          actor: resolvedActor,
          details: {
            summary: `Rental bill #${bill.billNumber} reopened by ${resolvedActor.name} (${resolvedActor.role})`,
            reason: reason || "Administrative reopening",
          },
        });
      } catch (auditErr) {
        console.error("[reopenBill] Failed to record audit log:", auditErr);
      }
    }
    return updated;
  }

  async dispatchBillItems(billId: string, payload: any, actor?: any): Promise<Bill> {
    return this.updateBill(billId, { status: "OUT_ON_RENT" }, actor);
  }

  recalculateBillFinancials(bill: Bill, billPayments: Payment[] = []): void {
    const origGrand = bill.originalGrandTotal ?? bill.grandTotal;
    bill.originalGrandTotal = origGrand;

    const additionalDays = bill.additionalRentalCharges || 0;
    const damages = bill.approvedDamageCharges || 0;
    const missing = bill.approvedMissingCharges || 0;
    const lateFees = bill.lateFeeCharges || 0;
    const discount = bill.discountAmount || 0;

    const activePayments = billPayments.filter((p) => !p.isReversed);
    const advancePayments = activePayments
      .filter((p) => p.paymentType === "ADVANCE")
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const notRent = (t: string) => t === "SECURITY_DEPOSIT" || t === "DEPOSIT_REFUND" || t === "ADVANCE";
    const regularPayments = round2(
      activePayments.filter((p) => !notRent(p.paymentType)).reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );
    const recordedDeposits = round2(
      activePayments.filter((p) => p.paymentType === "SECURITY_DEPOSIT").reduce((sum, p) => sum + Number(p.amount || 0), 0) -
        activePayments.filter((p) => p.paymentType === "DEPOSIT_REFUND").reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );

    // Paid figures come only from payments that are not reversed, so a reversed
    // (wrongly typed) payment really comes off the bill. Every rupee taken on a
    // bill, the advance included, has its own payment record.
    const effectiveAdvance = round2(advancePayments);
    bill.advancePaid = effectiveAdvance;
    const actualAmountPaid = regularPayments;
    const actualDepositHeld = Math.max(0, recordedDeposits);
    bill.amountPaid = actualAmountPaid;
    bill.securityDepositHeld = actualDepositHeld;

    const settlement = calculateFinalSettlement({
      originalGrandTotal: origGrand,
      additionalRentalCharges: additionalDays,
      approvedDamageCharges: damages,
      approvedMissingCharges: missing,
      lateFeeCharges: lateFees,
      taxRatePercent: billTaxRatePercent(bill),
      discountAmount: (bill as any).settlementDiscountAmount || 0,
      paymentsReceived: actualAmountPaid,
      advancePaid: effectiveAdvance,
      securityDepositReceived: actualDepositHeld,
      authorizedDepositDeductions: bill.depositAdjustment || 0,
    });

    bill.grandTotal = settlement.revisedGrandTotal;
    bill.amountInWords = numberToIndianWords(settlement.revisedGrandTotal);
    bill.depositRefundDue = settlement.depositRefundDue;

    const totalPaidTowardsRent = round2(actualAmountPaid + effectiveAdvance + (bill.depositAdjustment || 0));
    if (totalPaidTowardsRent >= settlement.revisedGrandTotal) {
      bill.balanceDue = 0;
      bill.customerCredit = round2(totalPaidTowardsRent - settlement.revisedGrandTotal);
      bill.paymentStatus = bill.customerCredit > 0 ? "OVERPAID" : "FULLY_PAID";
    } else if (totalPaidTowardsRent > 0) {
      bill.balanceDue = round2(settlement.revisedGrandTotal - totalPaidTowardsRent);
      bill.customerCredit = 0;
      bill.paymentStatus = "PARTIALLY_PAID";
    } else {
      bill.balanceDue = settlement.revisedGrandTotal;
      bill.customerCredit = 0;
      bill.paymentStatus = "UNPAID";
    }

    bill.updatedAt = new Date().toISOString();
  }

  async amendBill(
    billId: string,
    amendment: { reason: string; changes?: any; [key: string]: any },
    actorId?: any
  ): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error("Bill not found");
    if (bill.status === "CLOSED") {
      throw new Error("Closed bills cannot be edited. Any subsequent adjustments require reopening authorization.");
    }
    if (amendment.changes?.totalDispatched !== undefined && amendment.changes.totalDispatched !== bill.totalDispatched) {
      throw new Error("Dispatched quantities cannot be silently modified. Use additional dispatch or return records.");
    }

    const actor = this.resolveActor(actorId || amendment.changes?.actor);

    // The "Change bill" panel sends plain fields: a new to-date, extra days and
    // extra charges to ADD to the bill, and a note. Older callers send `changes`.
    const c: any = { ...(amendment.changes || {}) };
    delete c.actor;
    const extraDays = Math.max(0, Number(amendment.additionalRentalDays) || 0);
    const extraCharges = Math.max(0, round2(Number(amendment.additionalCharges) || 0));
    if (amendment.newExpectedReturnDate) c.expectedReturnDate = amendment.newExpectedReturnDate;
    if (extraDays > 0) {
      c.extraDays = extraDays;
      c.additionalRentalDays = Number(bill.additionalRentalDays || 0) + extraDays;
    }
    if (extraCharges > 0) {
      c.extraCharges = extraCharges;
      c.additionalRentalCharges = round2(Number(bill.additionalRentalCharges || 0) + extraCharges);
    }
    const changeNote = typeof amendment.notes === "string" ? amendment.notes.trim() : "";
    if (changeNote) c.note = changeNote;
    if (!c.expectedReturnDate && !c.rentalEndDate && c.additionalRentalCharges === undefined &&
        c.additionalRentalDays === undefined && c.lateFeeCharges === undefined && c.notes === undefined && !changeNote) {
      throw new Error("Nothing to change. Enter a new to-date, extra days or extra charges.");
    }

    if (!bill.amendments) bill.amendments = [];
    const amendmentRecord: BillAmendment = {
      id: crypto.randomUUID(),
      billId,
      amendmentNumber: bill.amendments.length + 1,
      reason: amendment.reason || "Authorized rental amendment",
      changes: JSON.parse(JSON.stringify(c)),
      createdAt: new Date().toISOString(),
      authorizedBy: actor.name,
    };
    bill.amendments.push(amendmentRecord);

    if (c.expectedReturnDate) {
      bill.expectedReturnDate = c.expectedReturnDate;
      bill.rentalEndDate = c.expectedReturnDate;
      if (bill.rentalStartDate) {
        bill.rentalDuration = calculateRentalDays(bill.rentalStartDate, c.expectedReturnDate);
        bill.rentalDays = bill.rentalDuration;
      }
    }
    if (c.rentalEndDate) {
      bill.rentalEndDate = c.rentalEndDate;
      bill.expectedReturnDate = c.rentalEndDate;
      if (bill.rentalStartDate) {
        bill.rentalDuration = calculateRentalDays(bill.rentalStartDate, c.rentalEndDate);
        bill.rentalDays = bill.rentalDuration;
      }
    }
    if (c.notes !== undefined) bill.notes = c.notes;
    if (c.additionalRentalDays !== undefined) bill.additionalRentalDays = Number(c.additionalRentalDays);
    if (c.additionalRentalCharges !== undefined) bill.additionalRentalCharges = Number(c.additionalRentalCharges);
    if (c.lateFeeCharges !== undefined) bill.lateFeeCharges = Number(c.lateFeeCharges);

    const payments = await this.getPayments(billId);
    this.recalculateBillFinancials(bill, payments);

    const updatedBill = await this.updateBill(billId, bill, actor);

    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "BILL_AMENDED",
      actionLabel: `Bill Amended (#${amendmentRecord.amendmentNumber})`,
      actor,
      details: {
        summary: `Amended bill #${bill.billNumber}: ${amendment.reason}`,
        amendmentNumber: amendmentRecord.amendmentNumber,
        reason: amendment.reason,
        changes: amendmentRecord.changes,
        newValues: {
          grandTotal: bill.grandTotal,
          balanceDue: bill.balanceDue,
        },
      },
    });

    return updatedBill;
  }

  async resolveDamageMissingIncident(
    billId: string,
    incidentId: string,
    decision: { action: "ADD_CHARGE" | "NO_CHARGE"; finalApprovedCharge?: number; decisionNotes?: string; actor?: any },
    actorId?: any
  ): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error("Bill not found");

    const incident = bill.incidents?.find((i) => i.id === incidentId);
    if (!incident) throw new Error("Incident not found");

    const actor = this.resolveActor(actorId || decision.actor);

    if (decision.action === "ADD_CHARGE") {
      const charge = Number(decision.finalApprovedCharge) || incident.proposedCharge || 0;
      if (!(charge > 0)) throw new Error("Type the charge amount, or choose No charge.");
      incident.chargeApprovalStatus = "ADD_CHARGE";
      incident.finalApprovedCharge = charge;
      incident.decisionNotes = decision.decisionNotes || "Charge approved and added to customer bill";
      incident.resolvedAt = new Date().toISOString();
      incident.resolvedBy = actor.name;
    } else {
      incident.chargeApprovalStatus = "NO_CHARGE";
      incident.finalApprovedCharge = 0;
      incident.decisionNotes = decision.decisionNotes || "Recorded incident without charging customer";
      incident.resolvedAt = new Date().toISOString();
      incident.resolvedBy = actor.name;
    }

    bill.approvedDamageCharges = (bill.incidents || [])
      .filter((inc) => inc.type === "DAMAGED" && inc.chargeApprovalStatus === "ADD_CHARGE")
      .reduce((sum, inc) => sum + (inc.finalApprovedCharge || 0), 0);
    bill.approvedMissingCharges = (bill.incidents || [])
      .filter((inc) => inc.type === "MISSING" && inc.chargeApprovalStatus === "ADD_CHARGE")
      .reduce((sum, inc) => sum + (inc.finalApprovedCharge || 0), 0);

    const allIncidentsResolved = !bill.incidents?.some((i) => i.chargeApprovalStatus === "PENDING_DECISION");
    const totalDispatched = bill.totalDispatched || 0;
    const totalAccounted = (bill.totalReturnedGood || 0) + (bill.totalDamaged || 0) + (bill.totalMissing || 0);

    if (allIncidentsResolved && totalAccounted >= totalDispatched && totalDispatched > 0) {
      bill.status = "PENDING_SETTLEMENT";
    }

    const payments = await this.getPayments(billId);
    this.recalculateBillFinancials(bill, payments);

    const updatedBill = await this.updateBill(billId, bill, actor);
    updatedBill.status = bill.status;
    updatedBill.totalDispatched = totalDispatched;
    updatedBill.incidents = bill.incidents;

    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "INCIDENT_RESOLVED",
      actionLabel: `Incident Resolved (${incident.type})`,
      actor,
      details: {
        incidentId,
        type: incident.type,
        decision: decision.action,
        finalApprovedCharge: incident.finalApprovedCharge,
        decisionNotes: incident.decisionNotes,
      },
    });

    return updatedBill;
  }

  async resolveIncident(billId: string, incidentId: string, payload: any, actor?: any): Promise<Bill> {
    return this.resolveDamageMissingIncident(billId, incidentId, payload, actor);
  }

  async recordIncident(billId: string, payload: any, actor?: any): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error(`Bill ${billId} not found`);

    const incidents = [...(bill.incidents || []), payload];
    return this.updateBill(billId, { incidents }, actor);
  }

  async recordBillReturn(
    billId: string,
    data: any,
    actorId?: any
  ): Promise<{ bill: Bill; returnRecord: ReturnRecord }> {
    if (this.executorOverride) {
      return this.executeRecordBillReturn(billId, data, actorId);
    }
    return this.withTransaction((txStore) => txStore.executeRecordBillReturn(billId, data, actorId));
  }

  private async executeRecordBillReturn(
    billId: string,
    data: any,
    actorId?: any
  ): Promise<{ bill: Bill; returnRecord: ReturnRecord }> {
    // 1. Lock and re-read bill before validating status
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
    if (!bill) throw new Error("Bill not found");
    if (bill.status === "CLOSED") {
      throw new Error("Cannot record return for a Closed bill.");
    }
    if (bill.status === "CANCELLED") {
      throw new Error("Cannot record return for a Cancelled bill.");
    }

    // 2. Lock company row in deterministic order (Bill -> Company -> GatePass -> Products)
    // to prevent deadlocks with concurrent operations (such as dispatches) that lock Company before Products.
    if (bill.companyId) {
      await this.getCompany(bill.companyId, { forUpdate: Boolean(this.executorOverride) });
    }

    // 2. Validate input items
    if (!data.items || !Array.isArray(data.items) || data.items.length === 0) {
      throw new Error("No items provided for return inspection.");
    }

    // 3. Locate existing gate pass(es) for this bill
    let allBillGpsQuery = this.supabase
      .from("gate_passes")
      .select("*")
      .eq("bill_id", billId)
      .order("created_at", { ascending: false });
    if (this.executorOverride) {
      allBillGpsQuery = (allBillGpsQuery as any).forUpdate();
    }
    const { data: gps, error: gpErr } = await allBillGpsQuery;
    if (gpErr) throw new Error(friendlyDbError("fetching gate passes", gpErr));

    let allBillGps = gps || [];
    if (allBillGps.length === 0) {
      if (this.executorOverride) {
        throw new Error(`Cannot record return: No dispatch or gate pass found for Bill #${bill.billNumber}.`);
      } else {
        // Backward-compatible fallback for legacy Supabase mode
        const gp = await this.createGatePass({
          companyId: bill.companyId,
          customerId: bill.customerId,
          customerName: bill.customerName,
          destinationBranch: "Main Site",
          destinationAddress: bill.customerAddress || "Tamil Nadu",
          billId: bill.id,
          expectedReturnDate: bill.expectedReturnDate || (data.returnDate || indiaToday()),
        });
        allBillGps = [gp];
      }
    }

    if (data.gatePassId) {
      const found = allBillGps.find((gp: any) => gp.id === data.gatePassId);
      if (!found) {
        throw new Error(`Gate pass ${data.gatePassId} not found or does not belong to Bill #${bill.billNumber}.`);
      }
    }

    // 4. Lock gate pass items across all gate passes for this bill
    const allBillGpIds = allBillGps.map((gp: any) => gp.id);
    let gpItemsQuery = this.supabase
      .from("gate_pass_items")
      .select("*")
      .in("gate_pass_id", allBillGpIds);
    if (this.executorOverride) {
      gpItemsQuery = (gpItemsQuery as any).forUpdate();
    }
    const { data: fetchedGpItems, error: gpItemsErr } = await gpItemsQuery;
    if (gpItemsErr) throw new Error(friendlyDbError("fetching gate pass items", gpItemsErr));
    const allBillGpItems = fetchedGpItems || [];

    // Filter candidate items if specific gatePassId was requested
    const candidateGpItems = data.gatePassId
      ? allBillGpItems.filter((gpi: any) => gpi.gate_pass_id === data.gatePassId)
      : allBillGpItems;

    // 5. Resolve each requested return line to the correct dispatched gate-pass item
    const resolvedLines: {
      it: any;
      matchingGpItem: any;
      good: number;
      damaged: number;
      missing: number;
      totalReturning: number;
    }[] = [];

    for (const it of (data.items || [])) {
      if (it.entryType === "note") continue;

      const damaged = Number(it.damagedQuantity ?? it.quantityDamaged ?? 0);
      const missing = Number(it.missingQuantity ?? it.quantityMissing ?? 0);
      let good = 0;
      if (it.quantityPhysicallyReturned !== undefined || it.physicalReturned !== undefined) {
        const physical = Number(it.quantityPhysicallyReturned ?? it.physicalReturned);
        good = Math.max(0, physical - damaged);
      } else {
        good = Number(it.goodQuantity ?? it.quantityReturnedGood ?? it.returnedGoodQuantity ?? 0);
      }

      // Check non-negative and finite quantities
      if (good < 0 || damaged < 0 || missing < 0 || !Number.isFinite(good) || !Number.isFinite(damaged) || !Number.isFinite(missing)) {
        throw new Error(`Negative or invalid return quantities are rejected for item "${it.itemName || it.productId}".`);
      }

      const totalReturning = good + damaged + missing;
      if (totalReturning <= 0) {
        throw new Error(`Return quantity for item "${it.itemName || it.productId}" must be greater than zero.`);
      }

      // Match against candidate gate-pass items
      let matchingGp: any = null;
      if (it.gatePassItemId) {
        matchingGp = candidateGpItems.find((gpi: any) => gpi.id === it.gatePassItemId);
        if (!matchingGp) {
          throw new Error(`Item "${it.itemName || it.productId}" specifies unknown or invalid gate pass item ID "${it.gatePassItemId}".`);
        }
      } else if (it.id && candidateGpItems.some((gpi: any) => gpi.id === it.id)) {
        matchingGp = candidateGpItems.find((gpi: any) => gpi.id === it.id);
      } else if (it.productId) {
        const matches = candidateGpItems.filter((gpi: any) => gpi.product_id === it.productId);
        if (matches.length === 0) {
          throw new Error(`Item "${it.itemName || it.productId}" does not match any dispatched gate pass line.`);
        }
        if (matches.length > 1) {
          throw new Error(`Ambiguous return line for product "${it.itemName || it.productId}": multiple dispatched gate pass lines match. Please provide gatePassItemId.`);
        }
        matchingGp = matches[0];
      } else {
        throw new Error(`Return line "${it.itemName || "unknown"}" missing valid product ID or gate pass item ID.`);
      }

      resolvedLines.push({
        it,
        matchingGpItem: matchingGp,
        good,
        damaged,
        missing,
        totalReturning,
      });
    }

    if (resolvedLines.length === 0) {
      throw new Error("No valid returnable item lines found in return payload.");
    }

    // Verify all return lines belong to a single gate pass (a Return header represents one gate pass receipt)
    const referencedGpIds = Array.from(new Set(resolvedLines.map((rl) => rl.matchingGpItem.gate_pass_id)));
    if (referencedGpIds.length > 1) {
      throw new Error(`Return lines span multiple gate passes (${referencedGpIds.join(", ")}). Please submit separate return records per gate pass.`);
    }
    const gatePassId = referencedGpIds[0];
    const gatePass = allBillGps.find((gp: any) => gp.id === gatePassId);

    // 6. Aggregate good + damaged + missing per gate-pass item before validating against outstanding quantity
    const aggregationMap = new Map<string, { matchingGpItem: any; totalReturning: number }>();
    for (const rl of resolvedLines) {
      const gpiId = rl.matchingGpItem.id;
      const existing = aggregationMap.get(gpiId) || { matchingGpItem: rl.matchingGpItem, totalReturning: 0 };
      existing.totalReturning += rl.totalReturning;
      aggregationMap.set(gpiId, existing);
    }

    for (const agg of aggregationMap.values()) {
      const { matchingGpItem, totalReturning } = agg;
      const dispatchedQty = Number(matchingGpItem.quantity_dispatched || 0);
      const prevAccounted =
        Number(matchingGpItem.quantity_returned || 0) +
        Number(matchingGpItem.quantity_damaged || 0) +
        Number(matchingGpItem.quantity_missing || 0);
      const outstanding = Math.max(0, dispatchedQty - prevAccounted);

      if (totalReturning > outstanding) {
        throw new Error(
          `Over-return rejected: requested return of ${totalReturning} units for "${matchingGpItem.item_name}" exceeds outstanding dispatched quantity of ${outstanding}.`
        );
      }
    }

    // 7. Deterministic Product Row Locking (Alphabetical by product_id)
    const uniqueProductIds: string[] = Array.from(
      new Set<string>(resolvedLines.filter((rl) => rl.it.productId).map((rl) => String(rl.it.productId)))
    ).sort();
    const productMap = new Map<string, Product>();
    for (const pId of uniqueProductIds) {
      const prod = await this.getProduct(pId, { forUpdate: Boolean(this.executorOverride) });
      if (!prod) {
        throw new Error(`Product ${pId} not found for return inspection.`);
      }
      productMap.set(pId, prod);
    }

    // 8. Generate Return Header Details
    const returnNumber = data.returnNumber || (await this.nextDailyNumber("returns", "return_number", "RET"));
    const retId = (data.id && typeof data.id === "string" && data.id.trim()) ? data.id.trim() : toValidUuid(data.id);
    const returnDate = data.returnDate || indiaToday();
    const actor = this.resolveActor(actorId || data.actor);

    let newGoodTotal = 0;
    let newDamagedTotal = 0;
    let newMissingTotal = 0;
    const returnItems: any[] = [];
    let thisReturnDamageCharges = 0;
    let thisReturnMissingCharges = 0;
    const retItemRows: any[] = [];

    // 9. Execute Product Stock Updates & Inventory Movements
    for (const vl of resolvedLines) {
      const { it, matchingGpItem, good, damaged, missing, totalReturning } = vl;

      newGoodTotal += good;
      newDamagedTotal += damaged;
      newMissingTotal += missing;

      if (it.productId) {
        const prod = productMap.get(it.productId);
        if (prod) {
          const newAvail = (prod.availableQuantity || 0) + good;
          const newRented = Math.max(0, (prod.rentedQuantity || 0) - totalReturning);
          const newDamaged = (prod.damagedQuantity || 0) + damaged;
          const newMissing = (prod.missingQuantity || 0) + missing;

          // Goods sent beyond the recorded stock come back as real pieces: raise
          // "total owned" so available never ends up above what we own.
          const countedPieces =
            newAvail + newRented + newDamaged + newMissing +
            (prod.reservedQuantity || 0) + (prod.maintenanceQuantity || 0);
          const newOwned = Math.max(prod.totalOwnedQuantity || 0, countedPieces);
          await this.updateProduct(it.productId, {
            availableQuantity: newAvail,
            rentedQuantity: newRented,
            damagedQuantity: newDamaged,
            missingQuantity: newMissing,
            ...(newOwned !== (prod.totalOwnedQuantity || 0) ? { totalOwnedQuantity: newOwned } : {}),
          });
          // The same item can come back on two lines (two halls) in one save:
          // the next line must start from these counts, not the first read.
          productMap.set(it.productId, {
            ...prod,
            totalOwnedQuantity: newOwned,
            availableQuantity: newAvail,
            rentedQuantity: newRented,
            damagedQuantity: newDamaged,
            missingQuantity: newMissing,
          });

          if (newOwned > (prod.totalOwnedQuantity || 0)) {
            const { error: ownErr } = await this.supabase.from("inventory_movements").insert({
              product_id: it.productId,
              movement_type: "MANUAL_ADJUSTMENT",
              quantity_change: newOwned - (prod.totalOwnedQuantity || 0),
              reference_type: "RETURN",
              reference_id: retId,
              balance_after: newAvail,
              notes: `Total owned raised ${prod.totalOwnedQuantity || 0} → ${newOwned}: pieces sent beyond recorded stock came back under Return ${returnNumber}`,
            });
            if (ownErr) throw new Error(friendlyDbError("inserting inventory movement", ownErr));
          }

          // Inventory Movement: RETURN_GOOD
          if (good > 0) {
            const { error: moveErr } = await this.supabase.from("inventory_movements").insert({
              product_id: it.productId,
              movement_type: "RETURN_GOOD",
              quantity_change: good,
              reference_type: "RETURN",
              reference_id: retId,
              balance_after: newAvail,
              notes: `Returned ${good} good condition units under Return ${returnNumber}`,
            });
            if (moveErr) throw new Error(friendlyDbError("inserting inventory movement", moveErr));
          }

          // Inventory Movement: RETURN_DAMAGED
          if (damaged > 0) {
            const { error: moveErr } = await this.supabase.from("inventory_movements").insert({
              product_id: it.productId,
              movement_type: "RETURN_DAMAGED",
              quantity_change: damaged,
              reference_type: "RETURN",
              reference_id: retId,
              balance_after: newAvail,
              notes: `Returned ${damaged} damaged units under Return ${returnNumber}`,
            });
            if (moveErr) throw new Error(friendlyDbError("inserting inventory movement", moveErr));
          }

          // Inventory Movement: RETURN_MISSING
          if (missing > 0) {
            const { error: moveErr } = await this.supabase.from("inventory_movements").insert({
              product_id: it.productId,
              movement_type: "RETURN_MISSING",
              quantity_change: -missing,
              reference_type: "RETURN",
              reference_id: retId,
              balance_after: newAvail,
              notes: `${missing} units reported missing under Return ${returnNumber}`,
            });
            if (moveErr) throw new Error(friendlyDbError("inserting inventory movement", moveErr));
          }
        }
      }

      // Update gate_pass_items record
      matchingGpItem.quantity_returned = Number(matchingGpItem.quantity_returned || 0) + good;
      matchingGpItem.quantity_damaged = Number(matchingGpItem.quantity_damaged || 0) + damaged;
      matchingGpItem.quantity_missing = Number(matchingGpItem.quantity_missing || 0) + missing;

      const { error: gpiUpdateErr } = await this.supabase
        .from("gate_pass_items")
        .update({
          quantity_returned: matchingGpItem.quantity_returned,
          quantity_damaged: matchingGpItem.quantity_damaged,
          quantity_missing: matchingGpItem.quantity_missing,
        })
        .eq("id", matchingGpItem.id);
      if (gpiUpdateErr) throw new Error(friendlyDbError("updating gate pass item", gpiUpdateErr));

      // Handle Damage Incident on Bill
      if (damaged > 0) {
        if (!bill.incidents) bill.incidents = [];
        const rawDecision = it.damageChargeDecision || it.chargeApprovalStatus;
        const damageAmount = Number(it.repairCost ?? it.damageChargeAmount ?? it.damageCharge ?? 0) || 0;
        const damageDecision: IncidentChargeStatus =
          (rawDecision === "CHARGE_CUSTOMER" || rawDecision === "ADD_CHARGE") && damageAmount > 0
            ? "ADD_CHARGE"
            : rawDecision === "NO_CHARGE" || rawDecision === "WAIVE" || rawDecision === "WAIVED"
            ? "NO_CHARGE"
            : "PENDING_DECISION";

        const incident: DamageMissingIncident = {
          id: crypto.randomUUID(),
          billId,
          productId: it.productId,
          productName: it.itemName || matchingGpItem.item_name || "Rental Product",
          quantityAffected: damaged,
          type: "DAMAGED",
          description: it.damageDescription || it.damageNotes || "Damaged during rental",
          inspectionDate: returnDate,
          proposedCharge: damageAmount,
          finalApprovedCharge: damageDecision === "ADD_CHARGE" ? damageAmount : 0,
          chargeApprovalStatus: damageDecision,
        };
        bill.incidents.push(incident);
        thisReturnDamageCharges += incident.finalApprovedCharge;
      }

      // Handle Missing Incident on Bill
      if (missing > 0) {
        if (!bill.incidents) bill.incidents = [];
        const rawDecision = it.missingChargeDecision || it.chargeApprovalStatus;
        const missingAmount = Number(it.replacementCost ?? it.missingChargeAmount ?? it.missingCharge ?? 0) || 0;
        const missingDecision: IncidentChargeStatus =
          (rawDecision === "CHARGE_CUSTOMER" || rawDecision === "ADD_CHARGE") && missingAmount > 0
            ? "ADD_CHARGE"
            : rawDecision === "NO_CHARGE" || rawDecision === "WAIVE" || rawDecision === "WAIVED"
            ? "NO_CHARGE"
            : "PENDING_DECISION";

        const incident: DamageMissingIncident = {
          id: crypto.randomUUID(),
          billId,
          productId: it.productId,
          productName: it.itemName || matchingGpItem.item_name || "Rental Product",
          quantityAffected: missing,
          type: "MISSING",
          description: it.missingDescription || it.missingNotes || "Missing upon return inspection",
          inspectionDate: returnDate,
          proposedCharge: missingAmount,
          finalApprovedCharge: missingDecision === "ADD_CHARGE" ? missingAmount : 0,
          chargeApprovalStatus: missingDecision,
        };
        bill.incidents.push(incident);
        thisReturnMissingCharges += incident.finalApprovedCharge;
      }

      // Update bill.branches items
      for (const branch of (bill.branches || [])) {
        const bItem = branch.items.find((bi) => bi.id === it.id || bi.productId === it.productId);
        if (bItem) {
          bItem.quantityReturnedGood = (bItem.quantityReturnedGood || 0) + good;
          bItem.returnedGoodQuantity = bItem.quantityReturnedGood;
          bItem.quantityDamaged = (bItem.quantityDamaged || 0) + damaged;
          bItem.quantityMissing = (bItem.quantityMissing || 0) + missing;
          const dispatched = bItem.dispatchedQuantity || bItem.quantity || 0;
          bItem.outstandingQuantity = Math.max(0, dispatched - bItem.quantityReturnedGood - bItem.quantityDamaged - bItem.quantityMissing);
        }
      }

      const returnItemId = (it.id && typeof it.id === "string" && it.id.trim()) ? it.id.trim() : toValidUuid(it.id);
      returnItems.push({
        id: returnItemId,
        returnId: retId,
        productId: it.productId,
        itemName: it.itemName || matchingGpItem.item_name,
        sizeSpec: it.sizeSpec || matchingGpItem.size_spec || "",
        quantityReturnedGood: good,
        quantityDamaged: damaged,
        quantityMissing: missing,
        damageNotes: it.damageNotes || null,
        missingNotes: it.missingNotes || null,
        damageCharge: damaged > 0 ? Number(it.damageChargeAmount || it.damageCharge || 0) : 0,
        missingCharge: missing > 0 ? Number(it.missingChargeAmount || it.missingCharge || 0) : 0,
        conditionStatus: damaged > 0 ? "DAMAGED" : missing > 0 ? "MISSING" : "GOOD",
      });

      retItemRows.push({
        id: returnItemId,
        return_id: retId,
        product_id: it.productId,
        gate_pass_item_id: matchingGpItem.id,
        item_name: it.itemName || matchingGpItem.item_name,
        quantity_expected: Number(matchingGpItem.quantity_dispatched || 0),
        quantity_returned_good: good,
        quantity_damaged: damaged,
        quantity_missing: missing,
        damage_notes: it.damageNotes || null,
      });
    }

    // 9. Update Gate Pass Status
    const targetGpItems = allBillGpItems.filter((gpi: any) => gpi.gate_pass_id === gatePassId);
    const allGpItemsReturned = targetGpItems.every(
      (gpi: any) =>
        Number(gpi.quantity_returned || 0) +
          Number(gpi.quantity_damaged || 0) +
          Number(gpi.quantity_missing || 0) >=
        Number(gpi.quantity_dispatched || 0)
    );
    const newGpStatus = allGpItemsReturned ? "RETURNED" : "PARTIALLY_RETURNED";
    const { error: gpUpdateErr } = await this.supabase
      .from("gate_passes")
      .update({ status: newGpStatus })
      .eq("id", gatePassId);
    if (gpUpdateErr) throw new Error(friendlyDbError("updating gate pass status", gpUpdateErr));

    // Charges for the whole bill, counted once from its damage/missing records
    const billCharges = chargesFromIncidents(bill.incidents);
    bill.approvedDamageCharges = billCharges.damage;
    bill.approvedMissingCharges = billCharges.missing;

    // 10. Insert Return Header Record
    const returnRecord: ReturnRecord = {
      id: retId,
      returnNumber,
      gatePassId,
      companyId: bill.companyId,
      customerId: bill.customerId || "WALK_IN",
      customerName: bill.customerName,
      returnDate,
      inspectedBy: data.inspectedBy || data.receivedBy || actor.name || "Store Executive",
      // This return's own charges (not the bill's running total)
      damageCharges: round2(thisReturnDamageCharges + thisReturnMissingCharges),
      lateFeeCharges: bill.lateFeeCharges || 0,
      depositAdjustment: bill.depositAdjustment || 0,
      items: returnItems,
      notes: typeof data.notes === "string" ? data.notes : JSON.stringify({
        userNotes: data.notes || null,
        totalReturnedGood: newGoodTotal,
        totalDamaged: newDamagedTotal,
        totalMissing: newMissingTotal,
        damageChargesThisReturn: round2(thisReturnDamageCharges),
        missingChargesThisReturn: round2(thisReturnMissingCharges),
      }),
      createdAt: new Date().toISOString(),
    };

    const retRow = mapReturnRecordToRow(returnRecord);
    const { error: retErr } = await this.supabase.from("returns").insert(retRow);
    if (retErr) throw new Error(friendlyDbError("recording return", retErr));

    // 11. Insert Return Items
    if (retItemRows.length > 0) {
      const { error: itemsErr } = await this.supabase.from("return_items").insert(retItemRows);
      if (itemsErr) throw new Error(friendlyDbError("inserting return items", itemsErr));
    }

    // 12. Update Bill Return Metrics, Status & Recalculate Financials
    bill.totalReturnedGood = (bill.totalReturnedGood || 0) + newGoodTotal;
    bill.totalDamaged = (bill.totalDamaged || 0) + newDamagedTotal;
    bill.totalMissing = (bill.totalMissing || 0) + newMissingTotal;
    bill.actualReturnDate = returnDate;

    // Derive authoritative totalDispatched from ALL gate pass items for this bill
    const totalDispatched = allBillGpItems.reduce(
      (sum: number, gpi: any) => sum + Number(gpi.quantity_dispatched || 0),
      0
    );
    bill.totalDispatched = totalDispatched;

    // Total accounted across all gate passes for this bill
    const totalAccounted = allBillGpItems.reduce(
      (sum: number, gpi: any) =>
        sum +
        Number(gpi.quantity_returned || 0) +
        Number(gpi.quantity_damaged || 0) +
        Number(gpi.quantity_missing || 0),
      0
    );

    const hasPendingIncidents = (bill.incidents || []).some(
      (i) => i.chargeApprovalStatus === "PENDING_DECISION"
    );

    if (totalDispatched > 0 && totalAccounted >= totalDispatched) {
      bill.status = hasPendingIncidents ? "RETURN_INSPECTION" : "PENDING_SETTLEMENT";
    } else if (totalAccounted > 0) {
      bill.status = "PARTIALLY_RETURNED";
    } else {
      bill.status = "ACTIVE";
    }

    const payments = await this.getPayments(billId);
    this.recalculateBillFinancials(bill, payments);

    const updatedBill = await this.updateBill(billId, bill, actor);
    updatedBill.status = bill.status;
    updatedBill.totalDispatched = totalDispatched;
    updatedBill.totalReturnedGood = bill.totalReturnedGood;
    updatedBill.totalDamaged = bill.totalDamaged;
    updatedBill.totalMissing = bill.totalMissing;
    updatedBill.approvedDamageCharges = bill.approvedDamageCharges;
    updatedBill.approvedMissingCharges = bill.approvedMissingCharges;
    updatedBill.incidents = bill.incidents;

    // 13. Required Audit Log
    try {
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "RETURN_RECORDED",
        actionLabel: `Return Recorded (${returnNumber})`,
        actor,
        details: {
          returnNumber,
          good: newGoodTotal,
          damaged: newDamagedTotal,
          missing: newMissingTotal,
          newStatus: bill.status,
          gatePassId,
          gatePassStatus: newGpStatus,
        },
      });
    } catch (auditErr) {
      console.error("[recordBillReturn] Failed to record return audit log:", auditErr);
      if (this.executorOverride) {
        throw auditErr;
      }
    }

    return { bill: updatedBill, returnRecord, id: retId } as any;
  }


  // ==========================================================================
  // PAYMENTS
  // ==========================================================================
  async getPayments(billId?: string): Promise<Payment[]> {
    let query = this.supabase.from("payments").select("*").order("created_at", { ascending: false });
    if (billId) {
      query = query.eq("bill_id", billId);
    }
    const { data, error } = await query;
    if (error) throw new Error(friendlyDbError("fetching payments", error));
    return (data || []).map(mapPaymentFromRow);
  }

  async recordPayment(data: any): Promise<Payment> {
    const id = data.id || crypto.randomUUID();
    const paymentNumber = data.paymentNumber || (await this.nextDailyNumber("payments", "payment_number", "RCPT"));

    let customerId = data.customerId;
    let customerName = data.customerName;
    let companyId = data.companyId;
    const paymentType = data.paymentType || "RENTAL_PAYMENT";
    const amount = round2(Number(data.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Type an amount more than ₹0.");
    if (data.billId) {
      const b = await this.getBill(data.billId);
      if (!b) throw new Error("Bill not found.");
      if (b.status === "CANCELLED") throw new Error("This bill is cancelled, so no money can be taken on it.");
      if (b.status === "CLOSED" && paymentType !== "DEPOSIT_REFUND") {
        throw new Error("This bill is finished, so no more money can be taken on it. Open it again first if this is needed.");
      }
      if (paymentType === "DEPOSIT_REFUND") {
        const held = round2(Number(b.securityDepositHeld || 0));
        if (held <= 0) throw new Error("No security deposit is held on this bill, so there is nothing to give back.");
        if (amount > held + 0.005) throw new Error(`Only ${held.toFixed(2)} rupees of deposit is held on this bill. Give back that much or less.`);
      }
      customerId = customerId || b.customerId;
      customerName = customerName || b.customerName;
      companyId = companyId || b.companyId;
    }

    const paymentMethod = data.paymentMethod || "CASH";
    const newPayment: Payment = {
      ...data,
      id,
      paymentNumber,
      companyId,
      customerId,
      customerName,
      paymentType,
      paymentMethod,
      amount,
      paymentDate: data.paymentDate || indiaToday(),
      isReversed: false,
      createdAt: new Date().toISOString(),
    };

    const row = mapPaymentToRow(newPayment);
    const { data: inserted, error } = await this.supabase
      .from("payments")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("recording payment", error));

    // Update bill payment balances if attached to a bill
    if (data.billId) {
      const bill = await this.getBill(data.billId);
      if (bill) {
        // Only rent payments and advances reduce the balance. A security deposit is held to be given back
        // (it used to count as rent paid, so the balance went down and a refund was still owed).
        const isAdvance = paymentType === "ADVANCE";
        const towardsRent = !isAdvance && paymentType !== "SECURITY_DEPOSIT" && paymentType !== "DEPOSIT_REFUND";
        bill.amountPaid = round2((bill.amountPaid || 0) + (towardsRent ? newPayment.amount : 0));
        bill.advancePaid = round2((bill.advancePaid || 0) + (isAdvance ? newPayment.amount : 0));
        this.recalculateBillFinancials(bill, await this.getPayments(data.billId));
        const newBalance = bill.balanceDue;
        const paymentStatus = bill.paymentStatus;

        await this.updateBill(data.billId, {
          amountPaid: bill.amountPaid,
          advancePaid: bill.advancePaid,
          securityDepositHeld: bill.securityDepositHeld,
          balanceDue: bill.balanceDue,
          customerCredit: bill.customerCredit,
          paymentStatus,
        });

        try {
          const resolvedActor = this.resolveActor(data.actor);
          await this.recordAuditLog({
            entityType: "BILL",
            entityId: data.billId,
            entityNumber: bill.billNumber,
            customerName: bill.customerName,
            action: "PAYMENT_RECORDED",
            actionLabel: `Payment Recorded (${newPayment.paymentType})`,
            actor: resolvedActor,
            details: {
              summary: `Payment of ₹${newPayment.amount.toFixed(2)} recorded via ${newPayment.paymentMethod} by ${resolvedActor.name} (${resolvedActor.role})`,
              paymentNumber: newPayment.paymentNumber,
              paymentType: newPayment.paymentType,
              paymentMethod: newPayment.paymentMethod,
              amount: newPayment.amount,
              newBalanceDue: newBalance,
              paymentStatus,
              notes: newPayment.notes,
            },
          });
        } catch (auditErr) {
          console.error("[recordPayment] Failed to record payment audit log:", auditErr);
          if (this.executorOverride) {
            throw auditErr;
          }
        }
      }
    }

    return mapPaymentFromRow(inserted);
  }

  /** The bill made from a quotation and not cancelled, if any (one small query, not the full bill list). */
  async getOpenBillForQuotation(quotationId: string): Promise<{ id: string; billNumber: string } | null> {
    const { data, error } = await this.supabase
      .from("bills")
      .select("id, bill_number")
      .eq("source_quotation_id", quotationId)
      .neq("status", "CANCELLED")
      .limit(1);
    if (error) throw new Error(friendlyDbError("checking the quotation's bill", error));
    const row = Array.isArray(data) ? data[0] : null;
    return row ? { id: row.id, billNumber: row.bill_number } : null;
  }

  /**
   * Take back a payment that was typed wrongly. The record stays (marked
   * reversed, with who and why) and the bill's paid amount and balance are
   * worked out again without it. Owner/admin only (checked by the route).
   */
  async reversePayment(paymentId: string, reason: string, actorId?: any): Promise<Payment> {
    const why = String(reason || "").trim();
    if (!why) throw new Error("Please write why this payment is being taken back.");
    const { data: row, error } = await this.supabase.from("payments").select("*").eq("id", paymentId).maybeSingle();
    if (error) throw new Error(friendlyDbError("reading the payment", error));
    if (!row) throw new Error("Payment not found.");
    if (row.is_reversed) throw new Error("This payment was already taken back.");
    const actor = this.resolveActor(actorId);

    let bill: Bill | null = null;
    if (row.bill_id) {
      bill = await this.getBill(row.bill_id);
      if (bill?.status === "CANCELLED") throw new Error("This bill is cancelled, so its payments cannot be changed.");
      if (bill?.status === "CLOSED" && row.payment_type !== "DEPOSIT_REFUND") {
        throw new Error("This bill is finished. Open it again first, then take back the payment.");
      }
      if (bill && row.payment_type === "SECURITY_DEPOSIT") {
        const held = round2(Number(bill.securityDepositHeld || 0));
        if (round2(Number(row.amount || 0)) > held + 0.005) {
          throw new Error("Part of this deposit was already given back. Take back the 'Deposit given back' entry first.");
        }
      }
    }

    const reversedAt = new Date().toISOString();
    const { error: upErr } = await this.supabase
      .from("payments")
      .update({ is_reversed: true, reversed_at: reversedAt, reversal_reason: `${why} (by ${actor.name})` })
      .eq("id", paymentId);
    if (upErr) throw new Error(friendlyDbError("taking back the payment", upErr));

    if (bill) {
      this.recalculateBillFinancials(bill, await this.getPayments(bill.id));
      await this.updateBill(bill.id, {
        amountPaid: bill.amountPaid,
        advancePaid: bill.advancePaid,
        securityDepositHeld: bill.securityDepositHeld,
        balanceDue: bill.balanceDue,
        customerCredit: bill.customerCredit,
        paymentStatus: bill.paymentStatus,
        grandTotal: bill.grandTotal,
        amountInWords: bill.amountInWords,
      });
    }

    await this.recordAuditLog({
      entityType: "BILL",
      entityId: row.bill_id || paymentId,
      entityNumber: bill?.billNumber || row.payment_number,
      customerName: bill?.customerName || row.customer_name || "",
      action: "PAYMENT_REVERSED",
      actionLabel: "Payment taken back",
      actor,
      details: {
        summary: `Payment ${row.payment_number} of ₹${Number(row.amount || 0).toFixed(2)} taken back: ${why}`,
        paymentNumber: row.payment_number,
        amount: Number(row.amount || 0),
        reason: why,
        newBalanceDue: bill?.balanceDue,
      },
    });

    const { data: after } = await this.supabase.from("payments").select("*").eq("id", paymentId).maybeSingle();
    return mapPaymentFromRow(after || row);
  }

  // ==========================================================================
  // OPERATIONS: GATE PASSES & RETURNS
  // ==========================================================================
  async getGatePasses(): Promise<GatePass[]> {
    const { data, error } = await this.supabase
      .from("gate_passes")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching gate passes", error));
    
    const gatePasses: GatePass[] = [];
    for (const gpRow of data || []) {
      const { data: itemRows } = await this.supabase
        .from("gate_pass_items")
        .select("*")
        .eq("gate_pass_id", gpRow.id);
      const items = (itemRows || []).map(mapGatePassItemFromRow);
      gatePasses.push(mapGatePassFromRow(gpRow, items));
    }
    return gatePasses;
  }

  async getGatePassesByBillId(billId: string): Promise<GatePass[]> {
    const { data, error } = await this.supabase
      .from("gate_passes")
      .select("*")
      .eq("bill_id", billId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching gate passes for bill", error));

    const gatePasses: GatePass[] = [];
    for (const gpRow of data || []) {
      const { data: itemRows } = await this.supabase
        .from("gate_pass_items")
        .select("*")
        .eq("gate_pass_id", gpRow.id);
      const items = (itemRows || []).map(mapGatePassItemFromRow);
      gatePasses.push(mapGatePassFromRow(gpRow, items));
    }
    return gatePasses;
  }

  async getGatePass(id: string): Promise<GatePass | null> {
    const { data, error } = await this.supabase
      .from("gate_passes")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;

    const { data: itemRows } = await this.supabase
      .from("gate_pass_items")
      .select("*")
      .eq("gate_pass_id", id);
    const items = (itemRows || []).map(mapGatePassItemFromRow);
    return mapGatePassFromRow(data, items);
  }

  async createGatePass(data: any): Promise<GatePass> {
    if (this.executorOverride) {
      return this.executeCreateGatePass(data);
    }
    return this.withTransaction((txStore) => txStore.executeCreateGatePass(data));
  }

  private async executeCreateGatePass(data: any): Promise<GatePass> {
    // 1. If billId is present, lock the bill row and validate dispatch eligibility & duplicates
    let bill: Bill | undefined;
    if (data.billId) {
      bill = await this.getBill(data.billId, { forUpdate: Boolean(this.executorOverride) });
      if (!bill) throw new Error(`Bill ${data.billId} not found`);

      if (bill.status === "CANCELLED") {
        throw new Error(`Bill #${bill.billNumber} is cancelled and cannot be dispatched.`);
      }
      if (bill.status === "CLOSED") {
        throw new Error(`Bill #${bill.billNumber} is finished. Open it again first if more goods must go out.`);
      }

      const existingGps = await this.getGatePassesByBillId(data.billId);
      if (existingGps && existingGps.length > 0) {
        const actor = this.resolveActor(data.actor);
        const role = String(actor.role || "").toUpperCase();
        const isElevated = role === "ADMIN" || role === "SUPER_ADMIN" || role === "OWNER";
        const isExplicitTrue = data.allowAdditionalDispatch === true;

        if (!isExplicitTrue || !isElevated) {
          const firstGpNum = existingGps[0].gatePassNumber || (existingGps[0] as any).gate_pass_number || existingGps[0].id;
          throw new Error(
            `Bill #${bill.billNumber} has already been dispatched under Gate Pass ${firstGpNum}. Duplicate dispatch rejected. Additional dispatches require ADMIN or OWNER authorization with explicit allowAdditionalDispatch flag.`
          );
        }
      }
    }

    // 2. Lock company row and generate unique gate pass number
    const company = await this.getCompany(data.companyId, { forUpdate: Boolean(this.executorOverride) });
    if (!company) throw new Error("Issuing company required");

    const gatePassNumber = data.gatePassNumber || (await this.getNextDocumentNumber(data.companyId, "GATE_PASS"));
    const id = toValidUuid(data.id);

    const customerId = data.customerId || bill?.customerId || "WALK_IN";
    let customerName = data.customerName || bill?.customerName;
    if (!customerName && data.customerId) {
      const cust = await this.getCustomer(data.customerId);
      if (cust) customerName = cust.name;
    }
    if (!customerName) {
      customerName = "Direct Customer";
    }

    const newGP: GatePass = {
      ...data,
      id,
      gatePassNumber,
      customerId,
      customerName,
      companySnapshot: data.companySnapshot || {
        id: company.id,
        name: company.name,
        gstin: company.gstin,
        phone: company.phone,
        address: company.address,
      },
      destinationBranch: data.destinationBranch || bill?.branches?.[0]?.branchName || "Main Site",
      destinationAddress: data.destinationAddress || bill?.customerAddress || data.destinationBranch || "Tamil Nadu, India",
      expectedReturnDate: data.expectedReturnDate || bill?.expectedReturnDate || indiaDateIn(7),
      status: data.status || "DISPATCHED",
      createdAt: new Date().toISOString(),
    };

    const row = mapGatePassToRow(newGP);
    const { data: inserted, error } = await this.supabase
      .from("gate_passes")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating gate pass", error));

    const createdItems: GatePassItem[] = [];
    const shortfalls: Array<{ productId: string; productName: string; requested: number; recordedAvailable: number; shortfall: number }> = [];
    // Anyone allowed to dispatch may go beyond the recorded stock; every shortfall is audited (below).
    const dispatchActor = this.resolveActor(data.actor);
    const shortfallReason = String(data.stockShortfallReason || "").trim() || "Dispatched beyond recorded stock";
    if (data.items && Array.isArray(data.items) && data.items.length > 0) {
      for (const it of data.items) {
        const qty = Number(it.quantityDispatched || it.quantity || 1);
        if (qty <= 0) continue;
        const gpItemId = toValidUuid(it.id);

        if (it.productId) {
          // 3a. Lock product row and re-read stock quantities
          const prod = await this.getProduct(it.productId, { forUpdate: Boolean(this.executorOverride) });
          if (!prod) {
            throw new Error(`Product ${it.productId} not found for dispatch.`);
          }

          // 3b. Guard against insufficient stock (prevent negative stock). When the recorded availability is wrong or zero the goods still
          // leave: the shortfall is audited, and recorded stock is never pushed below zero or silently topped up.
          const currentAvail = prod.availableQuantity || 0;
          const shortfall = Math.max(0, qty - currentAvail);
          if (shortfall > 0) {
            shortfalls.push({ productId: it.productId, productName: prod.name, requested: qty, recordedAvailable: currentAvail, shortfall });
          }

          // 3c. Insert into gate_pass_items
          const { data: gpItemRow, error: gpItemErr } = await this.supabase
            .from("gate_pass_items")
            .insert({
              id: gpItemId,
              gate_pass_id: id,
              product_id: it.productId,
              item_name: it.itemName || prod.name || "Dispatched Item",
              size_spec: it.sizeSpec || prod.sizeSpec || null,
              quantity_dispatched: qty,
              quantity_returned: 0,
              quantity_damaged: 0,
              quantity_missing: 0,
            })
            .select()
            .single();

          if (gpItemErr) throw new Error(friendlyDbError("inserting gate pass item", gpItemErr));
          if (gpItemRow) {
            createdItems.push(mapGatePassItemFromRow(gpItemRow));
          }

          // 3d. Adjust product stock: all dispatched units become "rented"; available drops only by what was recorded
          const newAvail = currentAvail - Math.min(currentAvail, qty);
          const newRented = (prod.rentedQuantity || 0) + qty;
          // Pieces sent beyond the recorded stock physically exist: raise "total owned"
          // so owned always equals ready + on rent + damaged + missing + held + repair.
          const oldOwned = prod.totalOwnedQuantity || 0;
          const countedPieces =
            newAvail + newRented + (prod.damagedQuantity || 0) + (prod.missingQuantity || 0) +
            (prod.reservedQuantity || 0) + (prod.maintenanceQuantity || 0);
          const newOwned = Math.max(oldOwned, countedPieces);
          await this.updateProduct(it.productId, {
            availableQuantity: newAvail,
            rentedQuantity: newRented,
            ...(newOwned !== oldOwned ? { totalOwnedQuantity: newOwned } : {}),
          });
          if (newOwned > oldOwned) {
            const { error: ownErr } = await this.supabase.from("inventory_movements").insert({
              product_id: it.productId,
              movement_type: "MANUAL_ADJUSTMENT",
              quantity_change: newOwned - oldOwned,
              reference_type: "GATE_PASS",
              reference_id: id,
              balance_after: newAvail,
              notes: `Total owned raised ${oldOwned} → ${newOwned}: Gate Pass ${gatePassNumber} sent more ${prod.name} than the stock showed`,
            });
            if (ownErr) throw new Error(friendlyDbError("inserting inventory movement", ownErr));
          }

          // 3e. Insert inventory movement audit record
          const { error: moveErr } = await this.supabase.from("inventory_movements").insert({
            product_id: it.productId,
            movement_type: "DISPATCH",
            quantity_change: -Math.min(currentAvail, qty),
            reference_type: "GATE_PASS",
            reference_id: id,
            balance_after: newAvail,
            notes:
              shortfall > 0
                ? `Dispatched ${qty} units under Gate Pass ${gatePassNumber}; only ${Math.min(currentAvail, qty)} were recorded as available - STOCK EXCEPTION for ${shortfall} (${shortfallReason})`
                : `Dispatched ${qty} units under Gate Pass ${gatePassNumber}`,
          });

          if (moveErr) throw new Error(friendlyDbError("inserting inventory movement", moveErr));
        } else {
          // Uncataloged or note line
          const { data: gpItemRow, error: gpItemErr } = await this.supabase
            .from("gate_pass_items")
            .insert({
              id: gpItemId,
              gate_pass_id: id,
              product_id: null,
              item_name: it.itemName || it.text || "Dispatched Item",
              size_spec: it.sizeSpec || null,
              quantity_dispatched: qty,
              quantity_returned: 0,
              quantity_damaged: 0,
              quantity_missing: 0,
            })
            .select()
            .single();

          if (gpItemErr) throw new Error(friendlyDbError("inserting gate pass item", gpItemErr));
          if (gpItemRow) {
            createdItems.push(mapGatePassItemFromRow(gpItemRow));
          }
        }
      }
    }

    if (shortfalls.length > 0) {
      // Written inside the same transaction: a dispatch that used the exception cannot exist without its audit trail
      await this.recordAuditLog({
        entityType: data.billId ? "BILL" : "GATE_PASS",
        entityId: data.billId || id,
        entityNumber: bill?.billNumber || gatePassNumber,
        customerName: customerName,
        action: "STOCK_SHORTFALL_DISPATCH",
        actionLabel: `Dispatched beyond recorded stock (${gatePassNumber})`,
        actor: dispatchActor,
        details: {
          summary: `${dispatchActor.name} dispatched more than the recorded available stock under Gate Pass #${gatePassNumber}: ${shortfallReason}`,
          gatePassNumber,
          reason: shortfallReason,
          items: shortfalls,
        },
      });
    }

    if (data.billId && bill) {
      try {
        const resolvedActor = this.resolveActor(data.actor);
        await this.recordAuditLog({
          entityType: "BILL",
          entityId: data.billId,
          entityNumber: bill.billNumber,
          customerName: bill.customerName,
          action: "DISPATCH_CREATED",
          actionLabel: `Gate Pass Dispatched (${gatePassNumber})`,
          actor: resolvedActor,
          details: {
            summary: `Dispatched equipment under Gate Pass #${gatePassNumber} by ${resolvedActor.name} (${resolvedActor.role})`,
            gatePassNumber,
            vehicleNumber: data.vehicleNumber,
            driverName: data.driverName,
            itemsCount: createdItems.length,
          },
        });
      } catch (auditErr) {
        console.error("[createGatePass] Failed to record dispatch audit log:", auditErr);
        if (this.executorOverride) {
          throw auditErr;
        }
      }
    }

    return mapGatePassFromRow(inserted, createdItems);
  }

  async getReturns(): Promise<ReturnRecord[]> {
    const { data, error } = await this.supabase
      .from("returns")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching returns", error));
    return (data || []).map(mapReturnRecordFromRow);
  }

  async recordReturn(data: any, actor?: any): Promise<ReturnRecord> {
    if (!data.items || !Array.isArray(data.items) || data.items.length === 0) {
      throw new Error("Cannot record return: At least one return item must be provided.");
    }

    let billId = data.billId;
    if (!billId && data.gatePassId) {
      const gp = await this.getGatePass(data.gatePassId);
      if (gp?.billId) {
        billId = gp.billId;
      }
    }

    if (billId) {
      const result = await this.recordBillReturn(billId, data, actor);
      return result.returnRecord;
    }

    throw new Error("Cannot record physical return: valid billId or gatePassId is required.");
  }

  // ==========================================================================
  // USERS, ROLES & AUTHENTICATION
  // ==========================================================================
  async getUsers(): Promise<User[]> {
    const { data, error } = await this.supabase
      .from("users")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw new Error(friendlyDbError("fetching users", error));
    return (data || []).map((row) => mapUserFromRow(row, false));
  }

  async getUser(id: string, includeSensitive = false): Promise<User | undefined> {
    const { data, error } = await this.supabase
      .from("users")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(friendlyDbError("fetching user", error));
    return data ? mapUserFromRow(data, includeSensitive) : undefined;
  }

  async getUserByEmail(email: string, includeSensitive = false): Promise<User | undefined> {
    const { data, error } = await this.supabase
      .from("users")
      .select("*")
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();

    if (error) throw new Error(friendlyDbError("fetching user by email", error));
    return data ? mapUserFromRow(data, includeSensitive) : undefined;
  }

  async getUserByUsernameOrEmail(identifier: string, includeSensitive = false): Promise<User | undefined> {
    const trimmed = identifier.trim().toLowerCase();
    const emailToSearch = trimmed.includes("@") ? trimmed : `${trimmed}@tamilnadusuppliers.com`;

    let { data, error } = await this.supabase
      .from("users")
      .select("*")
      .eq("email", emailToSearch)
      .maybeSingle();

    if (!data && !trimmed.includes("@")) {
      // exact username match first, then the legacy "starts with" lookup
      const byUsername = await this.supabase.from("users").select("*").ilike("username", trimmed).limit(1).maybeSingle();
      data = byUsername.data;
    }

    if (!data && !trimmed.includes("@")) {
      const res = await this.supabase
        .from("users")
        .select("*")
        .ilike("email", `${trimmed}%`)
        .maybeSingle();
      data = res.data;
    }

    if (error) throw new Error(friendlyDbError("fetching user", error));
    return data ? mapUserFromRow(data, includeSensitive) : undefined;
  }

  async createUser(data: any, actorRole?: string): Promise<User> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can create user accounts.");
    }

    // Validate on the server as well: the New Account page checks these, but the API must not rely on the page.
    const name = String(data.name ?? "").trim();
    if (!name) throw new Error("Full name is required.");
    const emailInput = String(data.email ?? "").trim().toLowerCase();
    const usernameInput = String(data.username ?? "").trim().toLowerCase();
    if (!emailInput && !usernameInput) throw new Error("Email or username is required.");
    if (emailInput && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) throw new Error("Email address is not valid.");
    if (data.role !== undefined && !["SUPER_ADMIN", "ADMIN", "BILLING", "EMPLOYEE"].includes(data.role)) {
      throw new Error("Role must be SUPER_ADMIN, ADMIN, BILLING or EMPLOYEE.");
    }
    if (!data.passwordHash && (typeof data.password !== "string" || data.password.length < 6)) {
      throw new Error("Password must be at least 6 characters.");
    }
    // A username-only account uses its username as the login email (the page allows email OR username)
    // (login maps a bare username to <username>@tamilnadusuppliers.com, so store it in that form)
    const loginEmail = emailInput || `${usernameInput}@tamilnadusuppliers.com`;
    const loginUsername = usernameInput || emailInput.split("@")[0];
    const sameEmail = await this.supabase.from("users").select("id").eq("email", loginEmail).limit(1).maybeSingle();
    const sameUsername = loginUsername
      ? await this.supabase.from("users").select("id").ilike("username", loginUsername).limit(1).maybeSingle()
      : { data: null };
    if (sameEmail.data || sameUsername.data) {
      throw new Error("An account with this email or username already exists.");
    }

    const id = data.id || crypto.randomUUID();
    const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : data.passwordHash;

    const defaultPerms = data.role === "ADMIN"
      ? ADMIN_PRESET_PERMISSIONS
      : data.role === "BILLING"
      ? BILLING_PRESET_PERMISSIONS
      : data.role === "SUPER_ADMIN"
      ? SUPER_ADMIN_PERMISSIONS
      : [];

    const permissions = (Array.isArray(data.permissions) && data.permissions.length > 0)
      ? data.permissions
      : defaultPerms;

    const newUser: User = {
      ...data,
      id,
      name,
      email: loginEmail,
      username: loginUsername,
      role: data.role || "EMPLOYEE",
      status: data.status || "ACTIVE",
      passwordHash,
      mustChangePassword: data.mustChangePassword !== false,
      permissions,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const row = mapUserToRow(newUser);
    const { data: inserted, error } = await this.supabase
      .from("users")
      .insert(row)
      .select()
      .single();

    if (error) {
      if ((error as any).code === "23505" || /duplicate key|unique/i.test(error.message)) {
        throw new Error("An account with this email or username already exists.");
      }
      throw new Error(friendlyDbError("creating user", error));
    }
    return mapUserFromRow(inserted, false);
  }

  async updateUser(id: string, updates: Partial<User> & { password?: unknown }, actorRole?: string): Promise<User> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can update accounts.");
    }

    const { password, ...changes } = updates;
    const clean: Partial<User> = { ...changes };

    // Same field rules as createUser, so an edit cannot save what a new account could not.
    if (clean.name !== undefined) {
      const name = String(clean.name ?? "").trim();
      if (!name) throw new Error("Full name is required.");
      clean.name = name;
    }
    if (clean.email !== undefined) {
      const email = String(clean.email ?? "").trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Email address is not valid.");
      clean.email = email;
    }
    if (clean.username !== undefined && clean.username !== null) {
      const username = String(clean.username).trim().toLowerCase();
      if (/\s/.test(username)) throw new Error("Username cannot have spaces.");
      clean.username = username || undefined; // a blank box leaves the username as it is
    }
    if (typeof clean.phone === "string") clean.phone = clean.phone.trim();
    if (clean.role !== undefined && !["SUPER_ADMIN", "ADMIN", "BILLING", "EMPLOYEE"].includes(clean.role)) {
      throw new Error("Role must be SUPER_ADMIN, ADMIN, BILLING or EMPLOYEE.");
    }
    if (clean.status !== undefined && !["ACTIVE", "INACTIVE"].includes(clean.status)) {
      throw new Error("Status must be Active or Inactive.");
    }

    // A new password typed on the Edit Account page: same rule as createUser, stored only as a bcrypt hash,
    // and the person must choose their own password at the next sign-in.
    if (password !== undefined && password !== null && password !== "") {
      const plain = typeof password === "string" ? password.trim() : "";
      if (plain.length < 6) throw new Error("Password must be at least 6 characters.");
      clean.passwordHash = await bcrypt.hash(plain, 10);
      clean.mustChangePassword = true;
    }

    await this.assertActiveSuperAdminRemains(id, clean);

    const row = mapUserToRow({ ...clean, updatedAt: new Date().toISOString() });
    delete row.id;

    const { data: updated, error } = await this.supabase
      .from("users")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating user", error));
    return mapUserFromRow(updated, false);
  }

  /** My Account: a signed-in person may change only their own name, phone, email and username. */
  async updateOwnProfile(id: string, updates: Record<string, unknown>): Promise<User> {
    const allowed: Partial<User> = {};
    if (updates.name !== undefined) allowed.name = updates.name as string;
    if (updates.phone !== undefined) allowed.phone = updates.phone as string | null;
    if (updates.email !== undefined) allowed.email = updates.email as string;
    if (updates.username !== undefined) allowed.username = updates.username as string | null;
    return this.updateUser(id, allowed);
  }

  /** Refuses a change that would leave no active Super Admin: nobody could then manage accounts or companies. */
  private async assertActiveSuperAdminRemains(id: string, changes: Partial<User>): Promise<void> {
    const lowersRole = changes.role !== undefined && changes.role !== "SUPER_ADMIN";
    const switchesOff = changes.status !== undefined && changes.status !== "ACTIVE";
    if (!lowersRole && !switchesOff) return;

    const target = await this.getUser(id);
    if (!target || target.role !== "SUPER_ADMIN" || target.status !== "ACTIVE") return;

    const { data, error } = await this.supabase
      .from("users")
      .select("id")
      .eq("role", "SUPER_ADMIN")
      .eq("status", "ACTIVE")
      .neq("id", id)
      .limit(1);
    if (error) throw new Error(friendlyDbError("checking Super Admin accounts", error));
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error("At least one Super Admin account must stay active. This change was not saved.");
    }
  }

  async deleteUser(id: string, actorRole?: string): Promise<boolean> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can delete accounts.");
    }

    const user = await this.getUser(id);
    if (user?.role === "SUPER_ADMIN") {
      throw new Error("Forbidden: The Super Administrator account cannot be deleted.");
    }

    const { error } = await this.supabase.from("users").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting user", error));
    return true;
  }

  async toggleUserStatus(id: string, actorRole?: string): Promise<User> {
    const user = await this.getUser(id);
    if (!user) throw new Error("User not found");
    if (user.role === "SUPER_ADMIN") {
      throw new Error("Forbidden: Super Administrator account status cannot be deactivated.");
    }

    const newStatus = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    return this.updateUser(id, { status: newStatus }, actorRole);
  }

  async resetUserPassword(id: string, newPassword: string, actorRole?: string): Promise<boolean> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can reset user passwords.");
    }

    const pw = String(newPassword || "").trim();
    if (pw.length < 6) throw new Error("Password must be at least 6 characters.");
    const passwordHash = await bcrypt.hash(pw, 10);
    await this.updateUser(id, { passwordHash, mustChangePassword: true }, actorRole);
    return true;
  }

  async changePassword(userId: string, oldPass: string, newPass: string): Promise<{ success: boolean; user: User }> {
    if (String(newPass || "").trim().length < 6) throw new Error("Password must be at least 6 characters.");
    const user = await this.getUser(userId, true);
    if (!user || !user.passwordHash) {
      throw new Error("User not found or credentials invalid.");
    }

    const valid = await bcrypt.compare(oldPass, user.passwordHash);
    if (!valid) {
      throw new Error("Current password verification failed.");
    }

    const newHash = await bcrypt.hash(newPass, 10);
    const updated = await this.updateUser(userId, { passwordHash: newHash, mustChangePassword: false });
    return { success: true, user: updated };
  }

  async verifyCredentialsAsync(username: string, password: string): Promise<User | null> {
    const user = await this.getUserByUsernameOrEmail(username, true);
    if (!user) {
      console.warn(`[login:credential-lookup] User '${username}' not found in database`);
      return null;
    }
    if (user.status !== "ACTIVE") {
      console.warn(`[login:credential-lookup] User '${username}' account status is '${user.status}' (not ACTIVE)`);
      return null;
    }
    if (!user.passwordHash) {
      console.warn(`[login:credential-lookup] User '${username}' has no password hash configured`);
      return null;
    }

    const matches = await bcrypt.compare(password, user.passwordHash);
    if (!matches) {
      console.warn(`[login:password-verification] Password hash comparison failed for user '${username}'`);
      return null;
    }

    // `user` is already a mapped User; map nothing twice (that dropped fields such as mustChangePassword).
    const { passwordHash: _passwordHash, ...safeUser } = user;
    void _passwordHash;
    return safeUser as User;
  }

  async isSuperAdminInitialized(): Promise<boolean> {
    const { count, error } = await this.supabase
      .from("users")
      .select("*", { count: "exact", head: true })
      .eq("role", "SUPER_ADMIN");

    if (error) return false;
    return (count || 0) > 0;
  }

  async getSuperAdmin(): Promise<User | undefined> {
    const { data } = await this.supabase
      .from("users")
      .select("*")
      .eq("role", "SUPER_ADMIN")
      .maybeSingle();

    return data ? mapUserFromRow(data, false) : undefined;
  }

  async setupInitialSuperAdmin(data: any): Promise<User> {
    const alreadyInit = await this.isSuperAdminInitialized();
    if (alreadyInit) {
      throw new Error("Super Administrator account is already initialized.");
    }

    return this.createUser({
      ...data,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      permissions: SUPER_ADMIN_PERMISSIONS,
      mustChangePassword: false,
    });
  }

  // ==========================================================================
  // SESSIONS
  // ==========================================================================
  async getSessions(filter?: { status?: string; userId?: string; search?: string }): Promise<UserSession[]> {
    let query = this.supabase
      .from("sessions")
      .select("*")
      .order("created_at", { ascending: false });

    if (filter?.status) {
      query = query.eq("status", filter.status);
    }
    if (filter?.userId) {
      query = query.eq("user_id", filter.userId);
    }

    const { data, error } = await query;
    if (error) throw new Error(friendlyDbError("fetching sessions", error));
    let sessions = (data || []).map(mapSessionFromRow);
    if (filter?.search) {
      const s = filter.search.toLowerCase();
      sessions = sessions.filter(
        (sess) =>
          (sess.userName && sess.userName.toLowerCase().includes(s)) ||
          (sess.username && sess.username.toLowerCase().includes(s)) ||
          (sess.ipAddress && sess.ipAddress.includes(s))
      );
    }
    return sessions;
  }

  async getSession(id: string): Promise<UserSession | undefined> {
    const { data, error } = await this.supabase
      .from("sessions")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) return undefined;
    return data ? mapSessionFromRow(data) : undefined;
  }

  async createSession(dataOrUserId: any, userAgent?: string, ipAddress?: string): Promise<UserSession> {
    const data = typeof dataOrUserId === "string"
      ? { userId: dataOrUserId, userAgent: userAgent || "Unknown", ipAddress: ipAddress || "127.0.0.1" }
      : dataOrUserId;

    const id = data.id || crypto.randomUUID();
    const session: UserSession = {
      ...data,
      id,
      userId: data.userId,
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      expiresAt: data.expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };

    const row = mapSessionToRow(session);
    const { data: inserted, error } = await this.supabase
      .from("sessions")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating session", error));
    return mapSessionFromRow(inserted);
  }

  async touchSession(id: string): Promise<void> {
    await this.supabase
      .from("sessions")
      .update({ last_activity_at: new Date().toISOString() })
      .eq("id", id);
  }

  async deleteSession(id: string): Promise<void> {
    await this.supabase.from("sessions").delete().eq("id", id);
  }

  async rejectSession(id: string, actorOrName?: any): Promise<UserSession> {
    const actor = this.resolveActor(actorOrName);
    const { data, error } = await this.supabase
      .from("sessions")
      .update({
        status: "REJECTED",
        rejected_at: new Date().toISOString(),
        rejected_by: actor.name,
        rejected_by_user_id: actor.id !== "system" ? actor.id : null,
      })
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("rejecting session", error));
    return mapSessionFromRow(data);
  }

  async markSessionSignedOut(sessionId: string): Promise<UserSession | null> {
    const { data, error } = await this.supabase
      .from("sessions")
      .update({ status: "SIGNED_OUT", last_activity_at: new Date().toISOString() })
      .eq("id", sessionId)
      .select()
      .maybeSingle();

    if (error) throw new Error(friendlyDbError("signing out session", error));
    return data ? mapSessionFromRow(data) : null;
  }

  // ==========================================================================
  // AUDIT LOGS & NOTIFICATIONS
  // ==========================================================================
  async recordAuditLog(log: any): Promise<AuditLog> {
    const actor = this.resolveActor(log.actor || {
      id: log.actorId,
      name: log.actorName,
      username: log.actorUsername,
      role: log.actorRole,
    });
    const id = log.id || crypto.randomUUID();
    const newLog: AuditLog = {
      ...log,
      id,
      actorId: actor.id,
      actorName: actor.name,
      actorUsername: actor.username || actor.name,
      actorRole: actor.role as any,
      createdAt: log.createdAt || new Date().toISOString(),
    };

    const row = mapAuditLogToRow({ ...newLog, actor });
    const { data: inserted, error } = await this.supabase
      .from("audit_logs")
      .insert(row)
      .select()
      .single();

    if (error) {
      console.error(`[SupabaseStore] Database error recording audit log: ${error.message}`, error);
      throw new Error(friendlyDbError("recording audit log", error));
    }
    return mapAuditLogFromRow(inserted);
  }

  async getAuditLogs(filters?: any): Promise<{ logs: AuditLog[]; totalCount: number }> {
    let query = this.supabase
      .from("audit_logs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    if (filters?.entityType) query = query.eq("entity_type", filters.entityType);
    if (filters?.entityId) query = query.eq("entity_id", filters.entityId);
    if (filters?.actorId) query = query.eq("actor_id", filters.actorId);
    if (filters?.limit) query = query.limit(filters.limit);

    const { data, count, error } = await query;
    if (error) throw new Error(friendlyDbError("fetching audit logs", error));

    return {
      logs: (data || []).map(mapAuditLogFromRow),
      totalCount: count || (data || []).length,
    };
  }

  async createActivityNotification(data: any): Promise<ActivityNotification> {
    const id = data.id || crypto.randomUUID();
    let userName = data.userName;
    let username = data.username;
    let role = data.role;

    if (data.userId && (!userName || !username || !role)) {
      const u = await this.getUser(data.userId);
      if (u) {
        if (!userName) userName = u.name;
        if (!username) username = u.username || u.email.split("@")[0];
        if (!role) role = u.role;
      }
    }

    const newNotif: ActivityNotification = {
      ...data,
      id,
      type: data.type || "SIGN_IN",
      sessionId: data.sessionId || crypto.randomUUID(),
      userName: userName || "System User",
      username: username || "system",
      role: role || "SUPER_ADMIN",
      // The table requires a title and message; callers (login) only pass the event details
      title: data.title || (data.type === "SIGN_IN" || !data.type ? "Account signed in" : "Account activity"),
      message:
        data.message ||
        `${userName || "A user"} (${role || "user"}) signed in${data.ipAddress && data.ipAddress !== "unknown" ? ` from ${data.ipAddress}` : ""}.`,
      isRead: false,
      isRejected: false,
      createdAt: new Date().toISOString(),
    };

    const row = mapNotificationToRow(newNotif);
    const { data: inserted, error } = await this.supabase
      .from("activity_notifications")
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("creating notification", error));
    return mapNotificationFromRow(inserted);
  }

  async createNotification(data: any): Promise<ActivityNotification> {
    return this.createActivityNotification(data);
  }

  async getActivityNotifications(userId?: string, role?: string): Promise<ActivityNotification[]> {
    let query = this.supabase
      .from("activity_notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    const { data, error } = await query;
    if (error) throw new Error(friendlyDbError("fetching notifications", error));
    return (data || []).map(mapNotificationFromRow);
  }

  async getNotifications(filter?: { unreadOnly?: boolean; limit?: number }): Promise<{
    notifications: ActivityNotification[];
    unreadCount: number;
  }> {
    let query = this.supabase
      .from("activity_notifications")
      .select("*")
      .order("created_at", { ascending: false });

    if (filter?.unreadOnly) {
      query = query.eq("is_read", false);
    }
    if (filter?.limit) {
      query = query.limit(filter.limit);
    } else {
      query = query.limit(50);
    }

    const { data, error } = await query;
    if (error) throw new Error(friendlyDbError("fetching notifications", error));

    const { count } = await this.supabase
      .from("activity_notifications")
      .select("*", { count: "exact", head: true })
      .eq("is_read", false);

    return {
      notifications: (data || []).map(mapNotificationFromRow),
      unreadCount: count || 0,
    };
  }

  async markNotificationRead(id: string): Promise<boolean> {
    const { error } = await this.supabase
      .from("activity_notifications")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("id", id);

    return !error;
  }

  async markNotificationsRead(notificationIds?: string[]): Promise<void> {
    const now = new Date().toISOString();
    let query = this.supabase
      .from("activity_notifications")
      .update({ is_read: true, read_at: now });

    if (notificationIds && notificationIds.length > 0) {
      query = query.in("id", notificationIds);
    } else {
      query = query.eq("is_read", false);
    }

    const { error } = await query;
    if (error) throw new Error(friendlyDbError("marking notifications read", error));
  }


  // ==========================================================================
  // DASHBOARD SUMMARY (Live Aggregated from Supabase)
  // ==========================================================================
  async getDashboardSummary(): Promise<any> {
    const [bills, quotations, products, payments] = await Promise.all([
      this.getBills(),
      this.getQuotations(),
      this.getProducts(),
      this.getPayments(),
    ]);

    const activeBills = bills.filter((b) => b.status !== "CLOSED" && b.status !== "CANCELLED");
    const overdueBills = bills.filter((b) => b.isOverdue);
    // Same rule as "Received" on the owner's Home: money paid against bills.
    // Security deposits are held to give back, not earned.
    const totalRevenue = payments.reduce(
      (sum, p) =>
        sum +
        (p.isReversed || p.paymentType === "SECURITY_DEPOSIT" || p.paymentType === "DEPOSIT_REFUND" ? 0 : Number(p.amount || 0)),
      0
    );
    const totalOutstanding = activeBills.reduce((sum, b) => sum + Number(b.balanceDue || 0), 0);

    const totalOwnedStock = products.reduce((sum, p) => sum + Number(p.totalOwnedQuantity || 0), 0);
    const availableStock = products.reduce((sum, p) => sum + Number(p.availableQuantity || 0), 0);
    const rentedStock = products.reduce((sum, p) => sum + Number(p.rentedQuantity || 0), 0);

    // ---- Dashboard figures (counts are bills/quotations, money is rupees; never mixed) ----
    const FINISHED = new Set(["CLOSED", "SETTLED", "PAID"]);
    const liveBills = bills.filter((b) => b.status !== "CANCELLED");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const daysLate = (date?: string | null) =>
      date ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date.slice(0, 10)}T00:00:00Z`)) / 86_400_000)) : 0;

    const bookedBills = liveBills.filter((b) => ["DRAFT", "ISSUED", "ACTIVE"].includes(b.status));
    const onRentBills = liveBills.filter((b) => b.status === "OUT_ON_RENT" || b.status === "PARTIALLY_RETURNED");
    const inspectionBills = liveBills.filter((b) => b.status === "RETURN_INSPECTION");
    const settlementBills = liveBills.filter((b) => b.status === "PENDING_SETTLEMENT");
    const finishedBills = liveBills.filter((b) => FINISHED.has(b.status));
    const lateBills = liveBills.filter((b) => !FINISHED.has(b.status) && b.isOverdue);
    const dueBills = liveBills.filter((b) => Number(b.balanceDue || 0) > 0);
    const openQuotes = quotations.filter((q) => (q.status === "ISSUED" || q.status === "SENT") && !q.convertedBillId);

    const paymentBucket = (b: (typeof liveBills)[number]) => {
      const due = Number(b.balanceDue || 0);
      const total = Number(b.grandTotal || 0);
      if (b.paymentStatus === "FULLY_PAID" || b.paymentStatus === "OVERPAID" || due <= 0) return "paid";
      if (b.paymentStatus === "PARTIALLY_PAID" || due < total) return "partly";
      return "unpaid";
    };
    const billedBills = liveBills.filter((b) => Number(b.grandTotal || 0) > 0);

    // Bills and quotations raised per day over the last 14 days (India dates)
    const activityDays: Array<{ date: string; label: string; quotations: number; bills: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000);
      const iso = d.toISOString().slice(0, 10);
      activityDays.push({
        date: iso,
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
        quotations: quotations.filter((q) => (q.quotationDate || q.createdAt || "").slice(0, 10) === iso).length,
        bills: liveBills.filter((b) => (b.billDate || b.createdAt || "").slice(0, 10) === iso).length,
      });
    }

    const billRow = (b: (typeof liveBills)[number]) => ({
      id: b.id,
      billNumber: b.billNumber,
      customerName: b.customerName,
      status: b.status,
      expectedReturnDate: b.expectedReturnDate || b.rentalEndDate || null,
      overdueDays: b.overdueDays ?? daysLate(b.expectedReturnDate || b.rentalEndDate),
      grandTotal: Number(b.grandTotal || 0),
      balanceDue: Number(b.balanceDue || 0),
    });

    return {
      totalBills: bills.length,
      totalQuotations: quotations.length,
      totalProducts: products.length,
      summaryCards: {
        activeRentalBills: onRentBills.length,
        productsAwaitingReturn: rentedStock,
        overdueRentals: lateBills.length,
        quotationsAwaitingCustomerResponse: openQuotes.length,
        returnsAwaitingInspection: inspectionBills.length,
        billsAwaitingPaymentOrClosure: dueBills.length,
      },
      charts: {
        billStages: {
          booked: bookedBills.length,
          onRent: onRentBills.length,
          inspection: inspectionBills.length,
          settlement: settlementBills.length,
          finished: finishedBills.length,
        },
        quotationWorkflow: {
          draft: quotations.filter((q) => q.status === "DRAFT").length,
          sent: quotations.filter((q) => q.status === "SENT" || q.status === "ISSUED").length,
          accepted: quotations.filter((q) => q.status === "ACCEPTED").length,
          rejected: quotations.filter((q) => q.status === "REJECTED" || q.status === "EXPIRED").length,
          converted: quotations.filter((q) => q.status === "CONVERTED" || !!q.convertedBillId).length,
        },
        stockCondition: {
          owned: totalOwnedStock,
          available: availableStock,
          onRent: rentedStock,
          damaged: products.reduce((sum, p) => sum + Number(p.damagedQuantity || 0), 0),
          missing: products.reduce((sum, p) => sum + Number(p.missingQuantity || 0), 0),
        },
        paymentOverview: {
          collected: totalRevenue,
          outstanding: liveBills.reduce((sum, b) => sum + Math.max(0, Number(b.balanceDue || 0)), 0),
          paidCount: billedBills.filter((b) => paymentBucket(b) === "paid").length,
          partlyPaidCount: billedBills.filter((b) => paymentBucket(b) === "partly").length,
          unpaidCount: billedBills.filter((b) => paymentBucket(b) === "unpaid").length,
        },
        rentalActivityOverTime: activityDays,
      },
      actionCenter: {
        overdueBills: lateBills.map(billRow).sort((a, b) => b.overdueDays - a.overdueDays).slice(0, 6),
        productsAwaitingReturn: onRentBills
          .map(billRow)
          .sort((a, b) => String(a.expectedReturnDate || "9999").localeCompare(String(b.expectedReturnDate || "9999")))
          .slice(0, 6),
        returnsAwaitingInspection: inspectionBills.map(billRow).slice(0, 6),
        quotationsAwaitingAction: openQuotes
          .sort((a, b) => String(b.quotationDate || "").localeCompare(String(a.quotationDate || "")))
          .slice(0, 6)
          .map((q) => ({
            id: q.id,
            quotationNumber: q.quotationNumber,
            customerName: q.customerName,
            status: q.status,
            quotationDate: q.quotationDate,
            grandTotal: Number(q.grandTotal || 0),
          })),
        billsAwaitingPaymentOrClosure: dueBills.map(billRow).sort((a, b) => b.balanceDue - a.balanceDue).slice(0, 6),
      },
      stats: {
        totalProducts: products.length,
        totalOwnedStock,
        availableStock,
        rentedStock,
        billsCount: bills.length,
        totalRevenue,
        totalOutstanding,
        securityDepositHeld: bills.reduce((sum, b) => sum + Number(b.securityDepositHeld || 0), 0),
        quotationsCount: quotations.length,
        quotesAwaitingApprovalCount: 0,
        quotesRequiringRevisionCount: quotations.filter((q) => q.status === "REQUIRES_REVISION").length,
        quotesAwaitingConversionCount: quotations.filter((q) => q.status === "ACCEPTED").length,
        billsOutOnRentCount: bills.filter((b) => b.status === "OUT_ON_RENT").length,
        billsDueTodayCount: 0,
        billsOverdueCount: overdueBills.length,
        billsPartiallyReturnedCount: bills.filter((b) => b.status === "PARTIALLY_RETURNED").length,
        billsAwaitingInspectionCount: bills.filter((b) => b.status === "RETURN_INSPECTION").length,
        billsPendingDamageDecisionsCount: 0,
        billsPendingSettlementCount: bills.filter((b) => b.status === "PENDING_SETTLEMENT").length,
        billsClosedCount: bills.filter((b) => b.status === "CLOSED").length,
      },
      operational: {
        quotesAwaitingApproval: [],
        quotesRequiringRevision: [],
        quotesAwaitingConversion: [],
        billsOutOnRent: [],
        billsDueToday: [],
        billsOverdue: [],
        billsPartiallyReturned: [],
        billsAwaitingInspection: [],
        billsPendingDamageDecisions: [],
        billsPendingSettlement: [],
        billsClosed: [],
      },
    };
  }
}

export const supabaseStore = new SupabaseStore();
export default supabaseStore;

