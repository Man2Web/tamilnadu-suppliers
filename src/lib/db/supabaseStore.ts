// ============================================================================
// TAMILNADU SUPPLIERS - SUPABASE DATA ACCESS SERVICE LAYER
// Supabase PostgreSQL is the SINGLE SOURCE OF TRUTH for all application data
// ============================================================================

import { cleanFootText, footNotesForBill, footNotesOf, footTermsOf } from "../footNotes";
import { cleanExtraCharges, extraChargesTotal } from "../extraCharges";
import { allocateRecordedReturns, applyRecordedReturnsToLines, chargesFromIncidents, type ReturnCounts } from "../billReturns";
import bcrypt from "bcryptjs";
import { friendlyDbError } from "./friendlyError";
import crypto from "crypto";
import { isImportedBill, IMPORTED_BILL_NO_DISPATCH } from "@/lib/excel/importedBill";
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
  applyBillOverdue,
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
  formatINR,
} from "../calculations/financial";
import {
  SUPER_ADMIN_PERMISSIONS,
  ADMIN_PRESET_PERMISSIONS,
  BILLING_PRESET_PERMISSIONS,
  checkUserPermission,
} from "../types/permissions";
import { indiaToday, indiaDateIn } from "@/lib/utils/indiaDate";
import {
  billDatesAfterEdit,
  billDatesNow,
  billDatesFromDays,
  billYearOf,
  extraDaysRentAfterEdit,
  isRealDate,
  plainDate,
  sentCountsByProduct,
  sentPiecesToTakeOff,
  SentItemsError,
  type BillParties,
  type ChangeBillInput,
} from "@/lib/billEdit";
import { longestLineDays, quoteEndDate } from "@/lib/calculations/quoteDates";
import { categoryOrDefault, cleanText, MAX_STOCK_QUANTITY, MAX_STOCK_QUANTITY_MESSAGE, productKey, productLabel } from "@/lib/inventory/productKey";
import { checkGstin, GST_STATE_CODES } from "@/lib/utils/gstin";
import { sacCodeProblem } from "@/lib/books/sacCode";
import { phoneDigits, findCustomerByPhone } from "@/lib/utils/phone";
import { mainCompany } from "@/lib/books/companies";
import {
  REFLECT_FAILED_MESSAGE,
  COMPANY_DISPLAY_FIELDS,
  changedCompanyFields,
  companySnapshotWithNewDetails,
  sameText,
  samePhoneOrBothEmpty,
  sameAddress,
  addressKey,
  sameSize,
  resizeItemOnLines,
  patchBranchItems,
  patchRows,
} from "./reflectChanges";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function toValidUuid(val?: string | null): string {
  if (val && UUID_REGEX.test(String(val).trim())) {
    return String(val).trim();
  }
  return crypto.randomUUID();
}

/** Text for an exact (case-insensitive) ILIKE match: %, _ and \ are taken literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Item lines of a quotation / bill (document_lines, or the items of a branch) with a renamed item's new
 * name on every line of that item. Note lines, lines of other items and everything else on a line stay as
 * they are. Null when no line changes.
 */
export function renameItemOnLines(lines: unknown, productId: string, newName: string): any[] | null {
  if (!Array.isArray(lines)) return null;
  let changed = false;
  const out = lines.map((line: any) => {
    if (!line || typeof line !== "object" || line.entryType === "note") return line;
    if (String(line.productId || "") !== productId || line.itemName === newName) return line;
    changed = true;
    return { ...line, itemName: newName };
  });
  return changed ? out : null;
}

/** Count for messages: 1 bill, 2 bills, 2 delivery challans. */
function countOf(n: number, word: string, plural = `${word}s`): string {
  return `${n} ${n === 1 ? word : plural}`;
}

/** "2 bills, 1 quotation and 3 payments" (empty parts left out). */
function listCounts(parts: string[]): string {
  const list = parts.filter(Boolean);
  return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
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

  /** One at a time until this transaction ends (standalone PostgreSQL only; nothing to do outside a transaction). */
  private async lockName(name: string): Promise<void> {
    const tx = this.executorOverride as { lockName?: (name: string) => Promise<void> } | null | undefined;
    if (tx && typeof tx.lockName === "function") await tx.lockName(name);
  }

  /**
   * Receipt / return numbers that run in order each day and never repeat:
   * RCPT-261219-001, RCPT-261219-002, ... (the date is India's date).
   */
  private async nextDailyNumber(table: "payments" | "returns", column: string, code: string): Promise<string> {
    const day = indiaToday().replace(/-/g, "").slice(2); // 261219
    const prefix = `${code}-${day}-`;
    await this.lockName(`${table}:number`); // two at the same moment must not take the same number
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
    const gstin = this.checkCompanyGstin(data);
    const sacProblem = sacCodeProblem(data.sacCode);
    if (sacProblem) throw new Error(sacProblem);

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
      gstin,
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
   * A new company needs its own invoice, quotation and delivery challan prefixes: blank prefixes, a prefix used twice,
   * or a prefix another company already uses would give two companies the same bill numbers.
   */
  private async checkNewCompanyPrefixes(
    data: {
      invoicePrefix?: unknown;
      quotationPrefix?: unknown;
      gatePassPrefix?: unknown;
    },
    excludeCompanyId?: string
  ): Promise<{ invoicePrefix: string; quotationPrefix: string; gatePassPrefix: string }> {
    const prefixes = {
      invoicePrefix: String(data.invoicePrefix ?? "").trim(),
      quotationPrefix: String(data.quotationPrefix ?? "").trim(),
      gatePassPrefix: String(data.gatePassPrefix ?? "").trim(),
    };
    const values = Object.values(prefixes);
    if (values.some((p) => !p)) {
      throw new Error("Please fill in all three number prefixes (invoice, quotation and delivery challan).");
    }
    if (new Set(values.map((p) => p.toUpperCase())).size < values.length) {
      throw new Error("The invoice, quotation and delivery challan prefixes must all be different.");
    }

    const { data: rows, error } = await this.supabase
      .from("companies")
      .select("id, invoice_prefix, quotation_prefix, gate_pass_prefix");
    if (error) throw new Error(friendlyDbError("checking company prefixes", error));
    const used = new Set<string>();
    for (const row of rows || []) {
      if (excludeCompanyId && row.id === excludeCompanyId) continue;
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

  /**
   * GSTIN of a company: must pass the offline check (format, state code, check digit), and its state code
   * must be the company's state (33 for Tamil Nadu). A GST registered company must have one.
   * Returns the cleaned GSTIN ("" when none).
   */
  private checkCompanyGstin(data: { gstin?: unknown; gstType?: unknown; state?: unknown; stateCode?: unknown }): string {
    const gstin = String(data.gstin ?? "").toUpperCase().replace(/\s+/g, "");
    const registered = data.gstType === "GST" || data.gstType === "GST_REGISTERED";
    if (!gstin) {
      if (registered) throw new Error("Type the company's GSTIN (a GST registered company needs one).");
      return "";
    }
    const check = checkGstin(gstin);
    if (!check.isValid) throw new Error(`GSTIN ${gstin}: ${check.problem || "this is not a valid GSTIN."}`);
    const typedCode = String(data.stateCode ?? "").trim();
    const stateName = String(data.state ?? "").trim().toLowerCase();
    const codeForState = Object.entries(GST_STATE_CODES).find(([, name]) => name.toLowerCase() === stateName)?.[0];
    const expected = /^\d{2}$/.test(typedCode) ? typedCode : codeForState;
    if (expected && check.stateCode !== expected) {
      throw new Error(
        `GSTIN ${gstin} starts with ${check.stateCode} (${check.stateName}), but the company's state code is ${expected}` +
          `${GST_STATE_CODES[expected] ? ` (${GST_STATE_CODES[expected]})` : ""}. Check the GSTIN or the state.`
      );
    }
    return gstin;
  }

  /**
   * Changes a company. A changed name, address, phone, email, bank details, signatory, logo or SAC code also
   * goes on every old bill, quotation and delivery challan of the company (same transaction: all or nothing). The
   * GSTIN, GST type and state on old bills stay as they were, and bill numbers never change (a new prefix is
   * only for new bills).
   */
  async updateCompany(id: string, updates: Partial<Company>, actorRole?: string, actorName?: string | null): Promise<Company> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can update issuing companies.");
    }
    // Only counters or on/off: nothing shown on old bills can change
    if (!COMPANY_DISPLAY_FIELDS.some((k) => k in updates)) return this.saveCompanyChanges(id, updates);

    return this.withTransaction(async (tx) => {
      const before = await tx.getCompany(id, { forUpdate: Boolean(tx.executorOverride) });
      if (!before) throw new Error("Company not found.");
      const saved = await tx.saveCompanyChanges(id, updates);
      const fields = changedCompanyFields(before, saved);
      if (fields.length === 0) return saved;

      let changed: { bills: number; quotations: number; gatePasses: number };
      try {
        changed = await tx.putNewCompanyDetailsOnRecords(saved);
      } catch (err: any) {
        console.error(`[SupabaseStore] Putting company "${saved.name}" details on old bills failed:`, err?.message || err);
        throw new Error(REFLECT_FAILED_MESSAGE);
      }
      const words: Record<string, string> = {
        name: "name", displayName: "display name", address: "address", phone: "phone", email: "email",
        bankName: "bank details", bankAccountNo: "bank details", bankBranch: "bank details", bankIfsc: "bank details",
        authorizedSignatoryTitle: "signatory", logoUrl: "logo", sacCode: "SAC code",
      };
      const what = [...new Set(fields.map((f) => words[f] || f))].join(", ");
      const where =
        changed.gatePasses > 0
          ? `${countOf(changed.bills, "bill")}, ${countOf(changed.quotations, "quotation")} and ${countOf(changed.gatePasses, "delivery challan", "delivery challans")}`
          : `${countOf(changed.bills, "bill")} and ${countOf(changed.quotations, "quotation")}`;
      const label = `Company details changed (${what}); updated on ${where} (GSTIN on old bills kept)`;
      const pick = (c: Company) => Object.fromEntries(fields.map((f) => [f, (c as any)[f] ?? null]));
      await tx.recordAuditLog({
        entityType: "COMPANY",
        entityId: saved.id,
        entityNumber: String(saved.displayName || saved.name || "").slice(0, 100),
        action: "COMPANY_DETAILS_CHANGED",
        actionLabel: label.length > 255 ? `${label.slice(0, 254)}…` : label,
        actor: { id: "system", name: actorName || "System", role: actorRole || "SUPER_ADMIN" },
        details: {
          summary: label,
          previousValues: pick(before),
          newValues: pick(saved),
          billsChanged: changed.bills,
          quotationsChanged: changed.quotations,
          gatePassesChanged: changed.gatePasses,
        },
      });
      return saved;
    });
  }

  /**
   * Puts a company's shown / printed details (name, address, phone, email, bank details, signatory, logo, SAC
   * code) on the company copy of every bill, quotation and delivery challan of the company, whatever their status.
   * GSTIN, GST type, state, state code, place of supply, PAN, the number prefixes and the terms stay as they
   * were on each document. Call it inside the company change's transaction.
   */
  async putNewCompanyDetailsOnRecords(company: Company): Promise<{ bills: number; quotations: number; gatePasses: number }> {
    const filter = { column: "company_id", value: company.id };
    const full = (row: any) => {
      const snapshot = companySnapshotWithNewDetails(row.company_snapshot, company as any);
      return snapshot ? { company_snapshot: snapshot } : null;
    };
    const bills = await this.patchJsonRows("bills", "company_snapshot", full, filter);
    const quotations = await this.patchJsonRows("quotations", "company_snapshot", full, filter);
    // A delivery challan keeps a short copy (name, phone, address): only those details change
    const gatePasses = await this.patchJsonRows(
      "gate_passes",
      "company_snapshot",
      (row) => {
        const snapshot = companySnapshotWithNewDetails(row.company_snapshot, company as any, true);
        return snapshot ? { company_snapshot: snapshot } : null;
      },
      filter
    );
    return { bills: bills.length, quotations: quotations.length, gatePasses: gatePasses.length };
  }

  /** Saves a company change (checked like a new company). No copies on old bills: see updateCompany. */
  private async saveCompanyChanges(id: string, updates: Partial<Company>): Promise<Company> {
    const sacProblem = "sacCode" in updates ? sacCodeProblem(updates.sacCode) : null;
    if (sacProblem) throw new Error(sacProblem);

    // Same checks as a new company, on the values the company will have after this change.
    // (Only fields that really change are checked, so an old saved value never blocks an unrelated edit.)
    const prefixKeys = ["invoicePrefix", "quotationPrefix", "gatePassPrefix"] as const;
    const gstKeys = ["gstin", "gstType", "state", "stateCode"] as const;
    if ([...prefixKeys, ...gstKeys].some((k) => k in updates)) {
      const current = await this.getCompany(id);
      if (!current) throw new Error("Company not found.");
      const changed = (k: keyof Company) =>
        k in updates && String((updates as any)[k] ?? "").trim().toUpperCase() !== String((current as any)[k] ?? "").trim().toUpperCase();
      const merged = { ...current, ...updates };
      if (prefixKeys.some(changed)) {
        updates = { ...updates, ...(await this.checkNewCompanyPrefixes(merged, id)) };
      }
      if (gstKeys.some(changed)) {
        updates = { ...updates, gstin: this.checkCompanyGstin(merged) };
      }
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

    // The database removes a company's bills, quotations, payments, delivery challans and returns together with it
    // (ON DELETE CASCADE), so a company that has any of them must never be deleted.
    if (await this.companyHasRecords(id)) {
      throw new Error("This company has customers, bills or payments, so it cannot be deleted. Switch it off instead.");
    }

    const { error } = await this.supabase.from("companies").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting company", error));
    return { success: true, message: "Company deleted successfully." };
  }

  /** True when any bill, quotation, payment, delivery challan or return belongs to the company. */
  private async companyHasRecords(companyId: string): Promise<boolean> {
    for (const table of ["bills", "quotations", "customers", "payments", "gate_passes", "returns", "expenses", "purchases"]) {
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
  // There is no "active" year: every bill is numbered in the year of its bill date (see below).
  // ==========================================================================
  /**
   * Where a company's bill numbers stand today: the current year's label (null with classic running
   * numbers), the highest bill number already used, and the number the next bill will get. Uses the same
   * rules as getNextDocumentNumber, but reads only (nothing is saved, no year is added).
   */
  async getNextBillNumberInfo(companyId: string): Promise<{
    yearLabel: string | null;
    prefix: string;
    lastUsed: number;
    nextNo: number;
    nextBillNumber: string;
  }> {
    const comp = await this.getCompany(companyId);
    if (!comp) throw new Error("Company not found.");
    const day = indiaToday();
    const { data: yearRows, error: yearError } = await this.supabase.from("financial_years").select("*");
    const years = yearError ? [] : Array.isArray(yearRows) ? yearRows : [];
    const dateOnly = (v: unknown) => String(v || "").slice(0, 10);

    let yearLabel: string | null = null;
    let prefix = comp.invoicePrefix || "TNS-";
    let start = comp.nextInvoiceNo || 1;
    if (years.length > 0) {
      const [yy, mm] = day.split("-").map(Number);
      const startYear = mm >= 4 ? yy : yy - 1;
      const label = `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
      const fy =
        years.find((y: any) => dateOnly(y.start_date) <= day && day <= dateOnly(y.end_date)) ||
        years.find((y: any) => y.label === label);
      yearLabel = fy ? fy.label : label;
      prefix = `${comp.invoicePrefix || "TNS-"}${yearLabel}/`;
      start = 1;
      if (fy) {
        const { data: seq } = await this.supabase
          .from("document_sequences")
          .select("*")
          .eq("company_id", comp.id)
          .eq("financial_year_id", fy.id)
          .eq("doc_type", "INVOICE")
          .maybeSingle();
        if (seq) start = Number(seq.next_no) || 1;
      }
    }

    const { data: billRows, error: billError } = await this.supabase
      .from("bills")
      .select("bill_number")
      .ilike("bill_number", `${escapeLike(prefix)}%`);
    if (billError) throw new Error(friendlyDbError("reading the bill numbers", billError));
    const used = new Set<number>();
    for (const row of Array.isArray(billRows) ? billRows : []) {
      const rest = String(row.bill_number || "").slice(prefix.length);
      if (String(row.bill_number || "").toUpperCase().startsWith(prefix.toUpperCase()) && /^\d+$/.test(rest)) used.add(Number(rest));
    }
    const lastUsed = used.size > 0 ? Math.max(...used) : 0;
    let nextNo = Math.max(1, start);
    while (used.has(nextNo)) nextNo++;
    return { yearLabel, prefix, lastUsed, nextNo, nextBillNumber: `${prefix}${String(nextNo).padStart(4, "0")}` };
  }

  /**
   * Edit company -> "Next bill number": the number the next bill of the current financial year gets
   * (or the next running number when years are not used). A number at or below one already used is refused.
   */
  async setNextBillNumber(companyId: string, nextNo: number, actorRole?: string) {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can change bill numbers.");
    }
    if (!Number.isInteger(nextNo) || nextNo < 1 || nextNo > 999_999) {
      throw new Error("Type the next bill number as a whole number, 1 or more.");
    }
    return this.withTransaction(async (tx) => {
      const comp = await tx.getCompany(companyId, { forUpdate: Boolean(tx.executorOverride) });
      if (!comp) throw new Error("Company not found.");
      const info = await tx.getNextBillNumberInfo(companyId);
      if (nextNo <= info.lastUsed) {
        throw new Error(
          `Bill ${info.prefix}${String(info.lastUsed).padStart(4, "0")} is already made, so the next bill number must be ${info.lastUsed + 1} or more.`
        );
      }
      if (info.yearLabel) {
        const fy = await tx.getFinancialYearForDate(indiaToday());
        if (!fy) throw new Error("Could not find the current financial year.");
        const now = new Date().toISOString();
        const { data: seq, error: seqError } = await tx.supabase
          .from("document_sequences")
          .select("*")
          .eq("company_id", comp.id)
          .eq("financial_year_id", fy.id)
          .eq("doc_type", "INVOICE")
          .maybeSingle();
        if (seqError) throw new Error(friendlyDbError("reading the bill number sequence", seqError));
        const { error: saveError } = seq
          ? await tx.supabase
              .from("document_sequences")
              .update({ next_no: nextNo, updated_at: now })
              .eq("company_id", comp.id)
              .eq("financial_year_id", fy.id)
              .eq("doc_type", "INVOICE")
          : await tx.supabase
              .from("document_sequences")
              .insert({ company_id: comp.id, financial_year_id: fy.id, doc_type: "INVOICE", next_no: nextNo, updated_at: now });
        if (saveError) throw new Error(friendlyDbError("saving the next bill number", saveError));
      } else {
        await tx.updateCompany(comp.id, { nextInvoiceNo: nextNo });
      }
      return tx.getNextBillNumberInfo(companyId);
    });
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
    fy: { id: string; label: string },
    onlyLook = false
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
    if (onlyLook) return candidate;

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

  /** The next free number of the company's series. `onlyLook` = to show on a new form; it is not used up. */
  async getNextDocumentNumber(
    companyId: string,
    docType: "INVOICE" | "QUOTATION" | "GATE_PASS",
    forDate?: string,
    onlyLook = false
  ): Promise<string> {
    const comp = await this.getCompany(companyId, { forUpdate: Boolean(this.executorOverride) });
    if (!comp) throw new Error("Issuing company not found");

    let num = 1;
    let prefix = "TNS-";

    if (docType === "INVOICE") {
      // The year of the bill date, not whichever year is switched on in Settings
      const billFy = await this.getFinancialYearForDate(forDate || indiaToday());
      if (billFy) return this.nextFinancialYearInvoiceNumber(comp, billFy, onlyLook);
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
      if (!onlyLook) await this.updateCompany(companyId, { nextInvoiceNo: num + 1 });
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
      if (!onlyLook) await this.updateCompany(companyId, { nextQuotationNo: num + 1 });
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
      if (!onlyLook) await this.updateCompany(companyId, { nextGatePassNo: num + 1 });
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

  /** The active item with this name and size (same rules as the duplicate check), if there is one. */
  async findActiveProductByKey(name: unknown, sizeSpec?: unknown, excludeId?: string): Promise<Product | undefined> {
    const key = productKey(name, sizeSpec);
    const { data, error } = await this.supabase.from("products").select("*");
    if (error) throw new Error(friendlyDbError("checking item names", error));
    const row = (Array.isArray(data) ? data : []).find(
      (r: any) => r.id !== excludeId && r.is_active !== false && productKey(r.name, r.size_spec) === key
    );
    return row ? mapProductFromRow(row) : undefined;
  }

  /**
   * Same rules for a new item and an edit: trimmed name and size, "General" when no category is chosen,
   * unit "Nos" when blank, rates 0 or more, and never two items in use with the same name and size
   * (items marked "Not in use" are left out of that check).
   */
  private async checkProductDetails(details: Partial<Product>, current?: Product): Promise<Partial<Product>> {
    const out: Partial<Product> = { ...details };
    if (details.name !== undefined || !current) {
      const name = cleanText(details.name);
      if (!name) throw new Error("Type the item name.");
      if (name.length > 120) throw new Error("The item name is too long.");
      out.name = name;
    }
    if (details.sizeSpec !== undefined) {
      const size = cleanText(details.sizeSpec);
      if (size.length > 60) throw new Error("The size is too long.");
      out.sizeSpec = size || null;
    }
    if (details.alias !== undefined) out.alias = cleanText(details.alias) || null;
    if (details.unit !== undefined || !current) out.unit = cleanText(details.unit) || "Nos";
    if (details.categoryName !== undefined || !current) {
      out.categoryName = categoryOrDefault(details.categoryName);
      // Keep the category link in step with the name (null when the category is not in the list yet)
      const { data: cats } = await this.supabase.from("categories").select("id, name");
      const cat = (Array.isArray(cats) ? cats : []).find(
        (c: any) => cleanText(c.name).toLowerCase() === String(out.categoryName).toLowerCase()
      );
      out.categoryId = cat ? cat.id : null;
    }
    const money: [keyof Product, string][] = [
      ["defaultRentalRate", "Rent per day"],
      ["securityDepositAmount", "Deposit"],
      ["replacementValue", "Replacement value"],
    ];
    for (const [field, label] of money) {
      const raw = (details as any)[field];
      if (raw === undefined) continue;
      const n = raw === null || raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be 0 or more.`);
      if (n > 10_000_000) throw new Error(`${label} is too big.`);
      (out as any)[field] = round2(n);
    }
    if (details.isActive !== undefined) out.isActive = details.isActive !== false;

    const name = out.name ?? current?.name;
    const size = out.sizeSpec !== undefined ? out.sizeSpec : current?.sizeSpec;
    const inUse = out.isActive ?? current?.isActive ?? true;
    if (inUse !== false) {
      await this.lockName("products:name"); // two people adding the same item at the same moment
      const clash = await this.findActiveProductByKey(name, size, current?.id);
      if (clash) {
        throw new Error(
          current
            ? `Another item is already called "${productLabel(clash)}". Change the name or size.`
            : `"${productLabel(clash)}" is already in the list. Add stock to it in Stock entry instead.`
        );
      }
    }
    return out;
  }

  async createProduct(data: any): Promise<Product> {
    if (this.executorOverride) return this.executeCreateProduct(data);
    return this.withTransaction((txStore) => txStore.executeCreateProduct(data));
  }

  async executeCreateProduct(data: any): Promise<Product> {
    const id = data.id || crypto.randomUUID();
    const checked = await this.checkProductDetails(data);
    const totalOwned = Number(data.totalOwnedQuantity || 0);
    if (!Number.isInteger(totalOwned) || totalOwned < 0) throw new Error("Stock must be a whole number, 0 or more.");
    if (totalOwned > MAX_STOCK_QUANTITY) throw new Error(MAX_STOCK_QUANTITY_MESSAGE);
    const available = data.availableQuantity !== undefined ? Number(data.availableQuantity) : totalOwned;

    const newProduct: Product = {
      ...data,
      ...checked,
      id,
      sku: data.sku || id,
      totalOwnedQuantity: totalOwned,
      availableQuantity: available,
      reservedQuantity: Number(data.reservedQuantity || 0),
      rentedQuantity: Number(data.rentedQuantity || 0),
      damagedQuantity: Number(data.damagedQuantity || 0),
      missingQuantity: Number(data.missingQuantity || 0),
      maintenanceQuantity: Number(data.maintenanceQuantity || 0),
      defaultRentalRate: Number(checked.defaultRentalRate || 0),
      securityDepositAmount: Number(checked.securityDepositAmount || 0),
      replacementValue: Number(checked.replacementValue || 0),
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
   * Safe edit for the Products screen / products API: name, size, unit, category, short name, rates and
   * "Not in use". Stock counts are never taken from the request (a changed total owned / damaged is
   * refused): stock changes only through Stock entry, Stock count, Purchase entry and bills, so every
   * change is in the stock history. Dispatch and return code keep using updateProduct.
   */
  async updateProductDetails(id: string, updates: Partial<Product>, actorName?: string | null): Promise<Product> {
    return this.withTransaction(async (tx) => {
      const live = await tx.getProduct(id, { forUpdate: true });
      if (!live) throw new Error("Product not found.");

      // One way to change stock: Stock count / Stock entry / Purchase entry / bills. An edit only changes details.
      for (const key of ["totalOwnedQuantity", "damagedQuantity"] as const) {
        const sent = (updates as any)[key];
        if (sent === undefined || sent === null || sent === "") continue;
        if (Number(sent) !== Number(live[key] || 0)) {
          throw new Error("Stock is changed in Stock count or Stock entry, so every change shows in the stock history.");
        }
      }
      const details: Partial<Product> = { ...updates };
      for (const key of [
        "id", "sku", "createdAt", "updatedAt", "totalOwnedQuantity", "damagedQuantity", "availableQuantity",
        "reservedQuantity", "rentedQuantity", "missingQuantity", "maintenanceQuantity",
      ] as const) {
        delete details[key];
      }
      const checked = await tx.checkProductDetails(details, live);
      const saved = await tx.updateProduct(live.id, checked);

      // A new name or size goes on every quotation, bill and delivery challan of this item too (same transaction: all or
      // nothing). A size goes only on lines that still show the old size; rates and quantities never change.
      const renamed = checked.name !== undefined && saved.name !== live.name;
      const resized = checked.sizeSpec !== undefined && String(saved.sizeSpec ?? "") !== String(live.sizeSpec ?? "");
      if (renamed || resized) {
        const quotationIds = new Set<string>();
        const billIds = new Set<string>();
        const gatePassIds = new Set<string>();
        try {
          if (renamed) await tx.putNewItemNameOnRecords(live.id, live.name, saved.name, { quotationIds, billIds, gatePassIds });
          if (resized) {
            await tx.putNewItemSizeOnRecords(live.id, live.sizeSpec ?? null, saved.sizeSpec ?? null, { quotationIds, billIds, gatePassIds });
          }
        } catch (err: any) {
          console.error(`[SupabaseStore] Putting "${saved.name}" on quotations and bills failed:`, err?.message || err);
          const what = renamed && resized ? "name and size" : renamed ? "name" : "size";
          throw new Error(
            `The ${what} could not be changed on the old quotations and bills, so nothing was changed. Please try again. (${err?.message || "database error"})`
          );
        }
        const changed = { quotations: quotationIds.size, bills: billIds.size, gatePasses: gatePassIds.size };
        const where =
          changed.gatePasses > 0
            ? `${countOf(changed.quotations, "quotation")}, ${countOf(changed.bills, "bill")} and ${countOf(changed.gatePasses, "delivery challan", "delivery challans")}`
            : `${countOf(changed.quotations, "quotation")} and ${countOf(changed.bills, "bill")}`;
        const sizeText = (s: unknown) => String(s ?? "").trim() || "no size";
        const sizeNote = `${renamed ? "size" : "Size"} changed: ${sizeText(live.sizeSpec)} → ${sizeText(saved.sizeSpec)}`;
        const label = [
          renamed ? `Name changed: ${live.name} → ${saved.name}` : "",
          resized ? sizeNote : "",
        ].filter(Boolean).join("; ") + `; updated on ${where}`;
        await tx.recordAuditLog({
          entityType: "PRODUCT",
          entityId: live.id,
          entityNumber: saved.name.slice(0, 100),
          action: renamed ? "PRODUCT_RENAMED" : "PRODUCT_SIZE_CHANGED",
          actionLabel: label.length > 255 ? `${label.slice(0, 254)}…` : label,
          actor: { id: "system", name: actorName || "System" },
          details: {
            summary: label,
            previousValues: { ...(renamed ? { name: live.name } : {}), ...(resized ? { sizeSpec: live.sizeSpec ?? null } : {}) },
            newValues: { ...(renamed ? { name: saved.name } : {}), ...(resized ? { sizeSpec: saved.sizeSpec ?? null } : {}) },
            quotationsChanged: changed.quotations,
            billsChanged: changed.bills,
            gatePassesChanged: changed.gatePasses,
          },
        });
      }
      return saved;
    });
  }

  /**
   * After an item is renamed in Products: puts the new name on every line of that item on quotations, bills
   * (their lines and damage / missing entries), delivery challans and returns, whatever their status, and on the
   * item's special customer rates, stock history rows and purchase lines that still show the old name (a
   * name typed differently on a purchase is kept). Note lines, other items, sizes, rates and quantities are
   * never touched. Call it inside the rename's transaction so either everything changes or nothing does.
   * Returns how many quotations, bills and delivery challans changed.
   */
  async putNewItemNameOnRecords(
    productId: string,
    oldName: string,
    newName: string,
    into?: { quotationIds: Set<string>; billIds: Set<string>; gatePassIds: Set<string> }
  ): Promise<{ quotations: number; bills: number; gatePasses: number }> {
    const quotationIds = into?.quotationIds ?? new Set<string>();
    const billIds = into?.billIds ?? new Set<string>();
    const gatePassIds = into?.gatePassIds ?? new Set<string>();

    // 1. Item rows of quotations, bills, delivery challans and returns (one row per item line)
    const itemTables: { table: string; parent: string; ids?: Set<string> }[] = [
      { table: "quotation_items", parent: "quotation_id", ids: quotationIds },
      { table: "bill_items", parent: "bill_id", ids: billIds },
      { table: "gate_pass_items", parent: "gate_pass_id", ids: gatePassIds },
      { table: "return_items", parent: "return_id" },
    ];
    for (const { table, parent, ids } of itemTables) {
      const hasEntryType = table === "quotation_items" || table === "bill_items";
      const { data, error } = await this.supabase
        .from(table)
        .select(`id, ${parent}, item_name${hasEntryType ? ", entry_type" : ""}`)
        .eq("product_id", productId);
      if (error) throw new Error(friendlyDbError(`reading ${table.replace(/_/g, " ")} of the item`, error));
      const rows = (Array.isArray(data) ? data : []).filter(
        (r: any) => r.entry_type !== "note" && r.item_name !== newName
      );
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        const { error: updError } = await this.supabase
          .from(table)
          .update({ item_name: newName })
          .in("id", chunk.map((r: any) => r.id));
        if (updError) throw new Error(friendlyDbError(`changing the item name on ${table.replace(/_/g, " ")}`, updError));
      }
      if (ids) for (const r of rows) if (r[parent]) ids.add(String(r[parent]));
    }

    // 2. The lines kept on each quotation / bill (document_lines, old branch lists, damage / missing entries)
    const renameBranches = (branches: unknown): any[] | null => {
      if (!Array.isArray(branches)) return null;
      let changed = false;
      const out = branches.map((b: any) => {
        const items = b && typeof b === "object" ? renameItemOnLines(b.items, productId, newName) : null;
        if (!items) return b;
        changed = true;
        return { ...b, items };
      });
      return changed ? out : null;
    };
    const documentPatch = (row: any, withIncidents: boolean): Record<string, any> | null => {
      const patch: Record<string, any> = {};
      const lines = renameItemOnLines(row.document_lines, productId, newName);
      if (lines) patch.document_lines = lines;
      const branches = renameBranches(row.branches);
      if (branches) patch.branches = branches;
      if (withIncidents && Array.isArray(row.incidents)) {
        let changed = false;
        const incidents = row.incidents.map((inc: any) => {
          if (!inc || String(inc.productId || "") !== productId || inc.productName === newName) return inc;
          changed = true;
          return { ...inc, productName: newName };
        });
        if (changed) patch.incidents = incidents;
      }
      return Object.keys(patch).length > 0 ? patch : null;
    };
    for (const id of await this.patchJsonRows("quotations", "document_lines, branches", (r) => documentPatch(r, false))) {
      quotationIds.add(id);
    }
    for (const id of await this.patchJsonRows("bills", "document_lines, branches, incidents", (r) => documentPatch(r, true))) {
      billIds.add(id);
    }

    // 3. Special customer rates and stock history rows of the item show its name too
    for (const table of ["customer_rates", "stock_entries"]) {
      const { error } = await this.supabase.from(table).update({ product_name: newName }).eq("product_id", productId);
      if (error) throw new Error(friendlyDbError(`changing the item name on ${table.replace(/_/g, " ")}`, error));
    }

    // 4. Purchase lines that still show the old name (a name typed differently from the vendor's bill is kept)
    await this.patchJsonRows("purchases", "items", (row) => {
      if (!Array.isArray(row.items)) return null;
      let changed = false;
      const items = row.items.map((it: any) => {
        if (!it || String(it.productId || "") !== productId || it.itemName !== oldName) return it;
        changed = true;
        return { ...it, itemName: newName };
      });
      return changed ? { items } : null;
    });

    return { quotations: quotationIds.size, bills: billIds.size, gatePasses: gatePassIds.size };
  }

  /**
   * After an item's size is changed in Products: puts the new size on the lines of that item on quotations,
   * bills and delivery challans (any status) that still show the old size. A size typed differently on a line, note
   * lines, other items, rates, quantities and amounts are never touched. Call it inside the change's
   * transaction. Adds the changed documents' ids to `into` and returns how many changed.
   */
  async putNewItemSizeOnRecords(
    productId: string,
    oldSize: string | null,
    newSize: string | null,
    into?: { quotationIds: Set<string>; billIds: Set<string>; gatePassIds: Set<string> }
  ): Promise<{ quotations: number; bills: number; gatePasses: number }> {
    const quotationIds = into?.quotationIds ?? new Set<string>();
    const billIds = into?.billIds ?? new Set<string>();
    const gatePassIds = into?.gatePassIds ?? new Set<string>();
    const size = String(newSize ?? "").trim() || null;

    // 1. Item rows of quotations, bills and delivery challans (returns keep no size)
    const itemTables: { table: string; parent: string; ids: Set<string> }[] = [
      { table: "quotation_items", parent: "quotation_id", ids: quotationIds },
      { table: "bill_items", parent: "bill_id", ids: billIds },
      { table: "gate_pass_items", parent: "gate_pass_id", ids: gatePassIds },
    ];
    for (const { table, parent, ids } of itemTables) {
      const hasEntryType = table !== "gate_pass_items";
      const parentOf = new Map<string, string>();
      const rowIds = await this.patchJsonRows(
        table,
        `${parent}, size_spec${hasEntryType ? ", entry_type" : ""}`,
        (r) => {
          if (r.entry_type === "note" || !sameSize(r.size_spec, oldSize) || String(r.size_spec ?? "") === String(size ?? "")) return null;
          if (r[parent]) parentOf.set(String(r.id), String(r[parent]));
          return { size_spec: size };
        },
        { column: "product_id", value: productId }
      );
      for (const id of rowIds) if (parentOf.has(id)) ids.add(parentOf.get(id)!);
    }

    // 2. The lines kept on each quotation / bill (document_lines and old branch lists)
    const linesOf = (lines: unknown) => resizeItemOnLines(lines, productId, oldSize, size);
    const documentPatch = (row: any): Record<string, any> | null => {
      const patch: Record<string, any> = {};
      const lines = linesOf(row.document_lines);
      if (lines) patch.document_lines = lines;
      const branches = patchBranchItems(row.branches, linesOf);
      if (branches) patch.branches = branches;
      return Object.keys(patch).length > 0 ? patch : null;
    };
    for (const id of await this.patchJsonRows("quotations", "document_lines, branches", documentPatch)) quotationIds.add(id);
    for (const id of await this.patchJsonRows("bills", "document_lines, branches", documentPatch)) billIds.add(id);

    return { quotations: quotationIds.size, bills: billIds.size, gatePasses: gatePassIds.size };
  }

  /**
   * Changes columns (JSON or plain) row by row: reads the rows (only those with `filter` when given), and for
   * the rows `patchOf` wants to change reads them again locked (inside a transaction) so a save made at the
   * same moment is not overwritten, then writes only the changed columns. Returns the ids of the rows changed.
   */
  private async patchJsonRows(
    table: string,
    columns: string,
    patchOf: (row: any) => Record<string, any> | null,
    filter?: { column: string; value: string }
  ): Promise<string[]> {
    return patchRows(this.supabase, table, columns, patchOf, {
      filter,
      lock: Boolean(this.executorOverride),
      action: `changing the old ${table.replace(/_/g, " ")}`,
    });
  }

  /** True when the item is on any bill, quotation, stock entry, purchase or customer rate. */
  async productIsUsed(productId: string): Promise<boolean> {
    for (const table of ["bill_items", "quotation_items", "stock_entries", "customer_rates"]) {
      const { data, error } = await this.supabase.from(table).select("id").eq("product_id", productId).limit(1);
      if (error) throw new Error(friendlyDbError("checking where the item is used", error));
      if (Array.isArray(data) && data.length > 0) return true;
    }
    const { data: purchases, error: purchaseError } = await this.supabase.from("purchases").select("items");
    if (purchaseError) throw new Error(friendlyDbError("checking purchases of the item", purchaseError));
    return (Array.isArray(purchases) ? purchases : []).some(
      (p: any) => Array.isArray(p.items) && p.items.some((it: any) => it && it.productId === productId)
    );
  }

  /**
   * Deletes an item only when it was never used. An item on a bill, quotation, stock entry or purchase is
   * refused: tick "Not in use" on it instead, so old bills and the stock history stay complete.
   * `discardNewItem` is only for undoing an item that was just added and whose opening stock failed.
   */
  async deleteProduct(id: string, options?: { discardNewItem?: boolean }): Promise<boolean> {
    const existing = await this.getProduct(id);
    if (!existing) return false;

    if (options?.discardNewItem) {
      const { error: entryError } = await this.supabase.from("stock_entries").delete().eq("product_id", existing.id);
      if (entryError) throw new Error(friendlyDbError("removing the new item's stock entries", entryError));
    } else if (await this.productIsUsed(existing.id)) {
      throw new Error(
        "This item is on bills, quotations, stock entries or purchases, so it cannot be deleted. Edit it and tick \"Not in use\" instead."
      );
    }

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

  /** The company of records saved without one: the first switched-on company, oldest first. */
  private async mainCompanyId(): Promise<string | null> {
    return mainCompany(await this.getCompanies())?.id || null;
  }

  /** The customers of one company, to find a phone or a name in. */
  private async customersOfCompany(companyId: string | null | undefined): Promise<Array<{ id: string; name: string; mobile: string; created_at?: string | null }>> {
    const { data, error } = await this.supabase.from("customers").select("id, name, mobile, company_id, created_at");
    if (error) throw new Error(friendlyDbError("finding the customer", error));
    const rows = (data || []) as Array<{ id: string; name: string; mobile: string; company_id?: string | null; created_at?: string | null }>;
    if (!companyId) return rows;
    // A customer saved without a company belongs to the main one
    const mainId = rows.some((r) => !r.company_id) ? await this.mainCompanyId() : null;
    return rows.filter((r) => (r.company_id || mainId) === companyId);
  }

  async createCustomer(data: any): Promise<Customer> {
    if (this.executorOverride) return this.executeCreateCustomer(data);
    return this.withTransaction((txStore) => txStore.executeCreateCustomer(data));
  }

  async executeCreateCustomer(data: any): Promise<Customer> {
    const companyId = data.companyId || (await this.mainCompanyId());
    // One phone, one customer in a company: a phone already saved for someone else is refused (same name with another
    // phone is fine, and so is the same phone in another company)
    const mobileToSave = data.mobile || data.phone || "";
    if (phoneDigits(mobileToSave)) {
      await this.lockName("customers:phone"); // two people adding the same customer at the same moment
      const owner = findCustomerByPhone(await this.customersOfCompany(companyId), mobileToSave);
      if (owner) throw new Error(`This phone number is already saved for ${owner.name}.`);
    }

    const id = data.id || crypto.randomUUID();
    const newCustomer: Customer = {
      ...data,
      id,
      companyId,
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

  /**
   * Changes a customer. A changed name, phone or address also goes on the customer's old bills and quotations
   * (and the name on their payments, delivery challans and special rates), but only where the copy there still shows
   * the old value: a bill whose "Billed to" was changed on purpose keeps its own. The GST no. on old bills never
   * changes, "Shipped to" is never touched, and a phone or address that is cleared is not wiped off old bills.
   * Same transaction as the change: all or nothing.
   */
  async updateCustomer(id: string, updates: Partial<Customer>, actorName?: string | null): Promise<Customer> {
    const row = mapCustomerToRow({
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    delete row.id;
    // The mapper puts "Tamil Nadu, India" when no address is given: a change that does not send the address
    // keeps the saved one (otherwise that stand-in would also go on the old bills)
    const u = updates as Partial<Customer> & { phone?: string; address?: string };
    if (u.billingAddress === undefined && u.address === undefined) delete row.billing_address;

    const touches = [u.name, u.mobile, u.phone, u.billingAddress, u.address].some((v) => v !== undefined);
    if (!touches) return this.saveCustomerRow(id, row);

    return this.withTransaction(async (tx) => {
      let lockQuery = tx.supabase.from("customers").select("*").eq("id", id);
      if (tx.executorOverride && typeof (lockQuery as any).forUpdate === "function") lockQuery = (lockQuery as any).forUpdate();
      const { data: beforeRow, error: readError } = await lockQuery.maybeSingle();
      if (readError) throw new Error(friendlyDbError("fetching customer", readError));
      if (!beforeRow) throw new Error("Customer not found.");
      const before = mapCustomerFromRow(beforeRow);
      const saved = await tx.saveCustomerRow(id, row);

      const change = {
        name: String(before.name ?? "") !== String(saved.name ?? ""),
        // A phone or address that is cleared does not wipe it off old bills
        phone: String(before.mobile ?? "") !== String(saved.mobile ?? "") && phoneDigits(saved.mobile) !== "",
        address: String(before.billingAddress ?? "") !== String(saved.billingAddress ?? "") && addressKey(saved.billingAddress) !== "",
      };
      if (!change.name && !change.phone && !change.address) return saved;

      let changed: Record<"bills" | "quotations" | "payments" | "gatePasses" | "rates", number>;
      try {
        changed = await tx.putNewCustomerDetailsOnRecords(id, before, saved, change);
      } catch (err: any) {
        console.error(`[SupabaseStore] Putting customer "${saved.name}" details on old bills failed:`, err?.message || err);
        throw new Error(REFLECT_FAILED_MESSAGE);
      }
      const what = [change.name && "name", change.phone && "phone", change.address && "address"].filter(Boolean).join(", ");
      const where = listCounts([
        countOf(changed.bills, "bill"),
        countOf(changed.quotations, "quotation"),
        changed.payments > 0 ? countOf(changed.payments, "payment") : "",
        changed.gatePasses > 0 ? countOf(changed.gatePasses, "delivery challan", "delivery challans") : "",
        changed.rates > 0 ? countOf(changed.rates, "special rate") : "",
      ]);
      const label = `Customer details changed (${what}); updated on ${where} (GST no. on old bills kept)`;
      const pick = (c: Customer) => ({
        ...(change.name ? { name: c.name } : {}),
        ...(change.phone ? { mobile: c.mobile } : {}),
        ...(change.address ? { billingAddress: c.billingAddress } : {}),
      });
      await tx.recordAuditLog({
        entityType: "CUSTOMER",
        entityId: saved.id,
        entityNumber: String(saved.name || "").slice(0, 100),
        customerName: saved.name,
        action: "CUSTOMER_DETAILS_CHANGED",
        actionLabel: label.length > 255 ? `${label.slice(0, 254)}…` : label,
        actor: { id: "system", name: actorName || "System" },
        details: {
          summary: label,
          previousValues: pick(before),
          newValues: pick(saved),
          billsChanged: changed.bills,
          quotationsChanged: changed.quotations,
          paymentsChanged: changed.payments,
          gatePassesChanged: changed.gatePasses,
          ratesChanged: changed.rates,
        },
      });
      return saved;
    });
  }

  private async saveCustomerRow(id: string, row: Record<string, any>): Promise<Customer> {
    const { data: updated, error } = await this.supabase
      .from("customers")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) throw new Error(friendlyDbError("updating customer", error));
    return mapCustomerFromRow(updated);
  }

  /**
   * After a customer's name, phone or address changed: puts the new value on the customer's bills and quotations
   * (any status) where the copy still shows the old value, and the new name on their payments, delivery challans and
   * special rates where it still shows the old name. GST no., "Shipped to", delivery addresses, money and
   * numbers are never touched. Call it inside the customer change's transaction.
   */
  async putNewCustomerDetailsOnRecords(
    customerId: string,
    before: Customer,
    after: Customer,
    change: { name: boolean; phone: boolean; address: boolean }
  ): Promise<Record<"bills" | "quotations" | "payments" | "gatePasses" | "rates", number>> {
    const filter = { column: "customer_id", value: customerId };
    const newName = String(after.name ?? "");
    const newPhone = String(after.mobile ?? "").trim();
    const newAddress = String(after.billingAddress ?? "");
    const documentPatch = (row: any): Record<string, any> | null => {
      const patch: Record<string, any> = {};
      if (change.name && sameText(row.customer_name, before.name) && row.customer_name !== newName) patch.customer_name = newName;
      if (change.phone && samePhoneOrBothEmpty(row.customer_phone, before.mobile) && row.customer_phone !== newPhone) {
        patch.customer_phone = newPhone;
      }
      if (change.address && sameAddress(row.customer_address, before.billingAddress) && row.customer_address !== newAddress) {
        patch.customer_address = newAddress;
      }
      return Object.keys(patch).length > 0 ? patch : null;
    };
    const columns = "customer_name, customer_phone, customer_address";
    const bills = await this.patchJsonRows("bills", columns, documentPatch, filter);
    const quotations = await this.patchJsonRows("quotations", columns, documentPatch, filter);

    const counts = { bills: bills.length, quotations: quotations.length, payments: 0, gatePasses: 0, rates: 0 };
    if (change.name) {
      const namePatch = (row: any) =>
        sameText(row.customer_name, before.name) && row.customer_name !== newName ? { customer_name: newName } : null;
      counts.payments = (await this.patchJsonRows("payments", "customer_name", namePatch, filter)).length;
      counts.gatePasses = (await this.patchJsonRows("gate_passes", "customer_name", namePatch, filter)).length;
      counts.rates = (await this.patchJsonRows("customer_rates", "customer_name", namePatch, filter)).length;
    }
    return counts;
  }

  async deleteCustomer(id: string): Promise<boolean> {
    const { error } = await this.supabase.from("customers").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting customer", error));
    return true;
  }

  /**
   * The saved customer a quotation or bill belongs to. The same person means the same phone number (digits only):
   *  - a customer picked on the screen is kept while the phone typed is still theirs;
   *  - otherwise the customer saved with this phone is used;
   *  - otherwise a new customer is saved. A same name with a different phone is a different (new) customer.
   * If the new customer cannot be saved, this throws, so a bill is never linked to a customer that does not exist.
   */
  async ensureCustomerId(data: {
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    customerGstin?: string | null;
    companyId?: string;
  }): Promise<string> {
    const phone = (data.customerPhone || "").trim();
    const name = (data.customerName || "").trim();
    const digits = phoneDigits(phone);

    // 1. The customer picked on the screen, while the phone typed is still theirs (or one of them has no phone)
    let picked: Customer | undefined;
    if (data.customerId) {
      picked = await this.getCustomer(data.customerId);
      const pickedDigits = phoneDigits(picked?.mobile);
      const theirs = picked && (!digits || !pickedDigits || pickedDigits === digits);
      if (picked && theirs) {
        const same = !data.companyId || (picked.companyId || (await this.mainCompanyId())) === data.companyId;
        if (same) return picked.id;
      } else picked = undefined;
    }

    // 2. The customer this company already has with this phone number (or, without a phone, the one with the same name)
    if (digits || picked) {
      const own = await this.customersOfCompany(data.companyId);
      const owner = digits
        ? findCustomerByPhone(own, phone)
        : own.find((c) => !phoneDigits(c.mobile) && c.name.trim().toLowerCase() === (name || picked!.name).trim().toLowerCase());
      if (owner) return owner.id;
    }

    // 3. A new customer
    const newCustId = crypto.randomUUID();
    // A customer of another company is written down again for this one, with the same details
    const newCustRow = mapCustomerToRow({
      id: newCustId,
      companyId: data.companyId || (await this.mainCompanyId()),
      name: name || picked?.name || "Direct Customer",
      mobile: phone || picked?.mobile || "",
      billingAddress: data.customerAddress || picked?.billingAddress || "Tamil Nadu",
      gstin: data.customerGstin || picked?.gstin || null,
      state: picked?.state || "Tamil Nadu",
      ...(picked ? { contactPerson: picked.contactPerson, whatsapp: picked.whatsapp, email: picked.email, postalCode: picked.postalCode } : {}),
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

    if (error) throw new Error(friendlyDbError("saving the new customer", error));
    if (!inserted?.id) throw new Error("The new customer could not be saved. Please try again.");
    return inserted.id;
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
    if (company.isActive === false) throw new Error("This company is switched off.");
    const dateError = getRentalDateError(data.rentalStartDate, data.rentalEndDate);
    if (dateError) throw new Error(dateError); // checked before a quotation number is allocated

    const quoteId = toValidUuid(data.id);
    const quotationNumber = data.handNumber
      ? await this.numberTypedByHand("quotations", quoteId, data.handNumber)
      : await this.getNextDocumentNumber(data.companyId, "QUOTATION");

    const branchItems = data.branches && Array.isArray(data.branches)
      ? data.branches.flatMap((b: any) => b.items || [])
      : [];
    const inputLines = (data.documentLines && data.documentLines.length > 0)
      ? data.documentLines
      : (data.items && data.items.length > 0)
      ? data.items
      : branchItems;

    // The New quotation page sends one Date and the Days on each item line: the rental runs for the longest
    // Days and its To date is worked out below (Date + longest Days - 1). A caller that sends its own To date
    // (as older quotations did) keeps it, with the days counted as before.
    const calculatedDays =
      data.rentalStartDate && data.rentalEndDate
        ? calculateRentalDays(data.rentalStartDate, data.rentalEndDate)
        : longestLineDays(inputLines) || Number(data.rentalDays) || 1;
    const rentalDuration = Math.max(
      1,
      (data.rentalEndDate && data.rentalDays !== undefined ? Number(data.rentalDays) : calculatedDays) || 1
    );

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
    // No To date sent: the last day is the Date plus the longest Days, less one (a 1-day rental ends the same day)
    const rentalEndDate = data.rentalEndDate || quoteEndDate(rentalStartDate, rentalDuration);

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
      footNotes: data.footNotes === undefined || data.footNotes === null ? null : cleanFootText(data.footNotes, "notes"),
      footTerms: data.footTerms === undefined || data.footTerms === null ? null : cleanFootText(data.footTerms, "terms"),
      shipToName: String(data.shipToName || "").trim().slice(0, 120) || null,
      shipToAddress: String(data.shipToAddress || "").trim().slice(0, 500) || null,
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
        // Hall / room typed for this item (kept with the line so it reaches the bill, PDF and delivery challan)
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

    // A new Date without a To date (the quotation page has only a Date): the rental runs for the longest Days
    // on the item lines, so the To date is Date + longest Days - 1.
    if (updates.rentalStartDate && updates.rentalEndDate === undefined) {
      const dayLines =
        [updates.documentLines, updates.items, existing.documentLines, existing.items].find((l) => Array.isArray(l) && l.length > 0) || [];
      const days = longestLineDays(dayLines as any[]) || Number(updates.rentalDays ?? existing.rentalDays) || 1;
      updates = { ...updates, rentalDays: days, rentalEndDate: quoteEndDate(updates.rentalStartDate, days) };
    }

    const dateError = getRentalDateError(
      updates.rentalStartDate ?? existing.rentalStartDate,
      updates.rentalEndDate ?? existing.rentalEndDate
    );
    if (dateError) throw new Error(dateError);

    // The phone says who the customer is. When it is changed to a phone already saved for a customer, the quotation
    // moves to that customer. Otherwise it stays as it is; the bill made from it finds or saves the customer by phone.
    if (
      !isFinished &&
      updates.customerPhone !== undefined &&
      updates.customerId === undefined &&
      phoneDigits(updates.customerPhone) !== phoneDigits(existing.customerPhone)
    ) {
      const owner = findCustomerByPhone(await this.customersOfCompany(existing.companyId), updates.customerPhone);
      if (owner) updates = { ...updates, customerId: owner.id };
    }

    if (updates.quotationNumber !== undefined) {
      const same = String(updates.quotationNumber).trim() === existing.quotationNumber;
      updates = { ...updates, quotationNumber: same ? existing.quotationNumber : await this.numberTypedByHand("quotations", id, String(updates.quotationNumber)) };
    }
    if (updates.footNotes !== undefined && updates.footNotes !== null) updates = { ...updates, footNotes: cleanFootText(updates.footNotes, "notes") };
    if (updates.footTerms !== undefined && updates.footTerms !== null) updates = { ...updates, footTerms: cleanFootText(updates.footTerms, "terms") };
    if (updates.shipToName !== undefined) updates = { ...updates, shipToName: String(updates.shipToName || "").trim().slice(0, 120) || null };
    if (updates.shipToAddress !== undefined) updates = { ...updates, shipToAddress: String(updates.shipToAddress || "").trim().slice(0, 500) || null };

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

  /**
   * A bill stops being a Draft once it is shared, printed or marked as sent. Only the first time is kept, except when
   * the bill was changed after it was sent: sending it again then records the new send and clears that mark.
   */
  async markBillSent(billId: string, actor?: any): Promise<{ sentAt: string; alreadySent: boolean; sentAgain?: boolean }> {
    const { data: row, error } = await this.supabase
      .from("bills")
      .select("id, bill_number, customer_name, status, sent_at, changed_after_sent_at")
      .eq("id", billId)
      .maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching bill", error));
    if (!row) throw new Error("Bill not found");
    const again = Boolean(row.sent_at && row.changed_after_sent_at);
    if (row.sent_at && !again) return { sentAt: row.sent_at, alreadySent: true };
    if (row.status === "CANCELLED") throw new Error("This bill is cancelled.");
    const resolvedActor = this.resolveActor(actor);
    const now = new Date().toISOString();
    let query = this.supabase
      .from("bills")
      .update({ sent_at: now, sent_by: resolvedActor?.name || null, changed_after_sent_at: null, updated_at: now })
      .eq("id", billId);
    if (!again) query = query.is("sent_at", null);
    const { error: upErr } = await query;
    if (upErr) throw new Error(friendlyDbError("marking bill as sent", upErr));
    try {
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: billId,
        entityNumber: row.bill_number,
        customerName: row.customer_name,
        action: "BILL_SENT",
        actionLabel: again ? "Changed bill sent again" : "Bill sent to customer",
        actor: resolvedActor,
        details: {
          summary: again
            ? `Bill ${row.bill_number} sent to the customer again after the changes`
            : `Bill ${row.bill_number} sent to the customer`,
        },
      });
    } catch (auditErr) {
      console.error("[markBillSent] Could not record audit log:", auditErr);
    }
    return { sentAt: now, alreadySent: false, sentAgain: again };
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

    // Batched query 1: Fetch delivery challans for all loaded bills
    const { data: allGps, error: gpErr } = await this.supabase
      .from("gate_passes")
      .select("id, bill_id, status")
      .in("bill_id", billIds);
    if (gpErr) throw new Error(friendlyDbError("fetching delivery challans for bills", gpErr));

    const gps = allGps || [];
    const gpIds = gps.map((gp: any) => gp.id).filter(Boolean);

    // Map billId -> list of delivery challans
    const billGpsMap = new Map<string, any[]>();
    for (const gp of gps) {
      if (gp.bill_id) {
        const list = billGpsMap.get(gp.bill_id) || [];
        list.push(gp);
        billGpsMap.set(gp.bill_id, list);
      }
    }

    // Batched query 2: Fetch delivery challan items for all loaded delivery challans
    const gpItemsByGpId = new Map<string, any[]>();
    if (gpIds.length > 0) {
      const { data: allGpi, error: gpiErr } = await this.supabase
        .from("gate_pass_items")
        .select("id, gate_pass_id, product_id, quantity_dispatched, quantity_returned, quantity_damaged, quantity_missing")
        .in("gate_pass_id", gpIds);
      if (gpiErr) throw new Error(friendlyDbError("fetching delivery challan items for bills", gpiErr));

      for (const gpi of allGpi || []) {
        if (gpi.gate_pass_id) {
          const list = gpItemsByGpId.get(gpi.gate_pass_id) || [];
          list.push(gpi);
          gpItemsByGpId.set(gpi.gate_pass_id, list);
        }
      }
    }

    const today = indiaToday();
    return billRows.map((row: any) => {
      const bill = mapBillFromRow(row);
      const billGps = billGpsMap.get(row.id) || [];
      const hasGps = billGps.length > 0;

      let dispatchedFromGps = 0;
      let returnedFromGps = 0;
      let damagedFromGps = 0;
      let missingFromGps = 0;
      const sentOf = new Map<string, number>();

      for (const gp of billGps) {
        const items = gpItemsByGpId.get(gp.id) || [];
        for (const item of items) {
          if (item.product_id) sentOf.set(item.product_id, (sentOf.get(item.product_id) || 0) + Number(item.quantity_dispatched || 0));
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
      // Item by item: pieces of an item that was taken off the bill must not hide another item still to be sent
      const orderedOf = new Map<string, number>();
      for (const l of bill.documentLines || []) if (l.entryType !== "note" && l.productId) orderedOf.set(l.productId, (orderedOf.get(l.productId) || 0) + Math.max(0, Number(l.quantity) || 0));
      bill.piecesLeftToSend = orderedOf.size ? Array.from(orderedOf).reduce((n, [p, qty]) => n + Math.max(0, qty - (sentOf.get(p) || 0)), 0) : undefined;

      if (hasGps) {
        // Goods went out on delivery challans, so those hold the real return counts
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
      // Late: to-date passed (India date) and goods still out
      applyBillOverdue(bill, today);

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

    // Fetch bill items, branches, payments, and delivery challans.
    // In transaction mode (single PoolClient), execute sequentially to avoid socket pipeline warnings;
    // in Supabase mode, execute in parallel to minimize network latency.
    let items: any[] = [];
    let branches: any[] = [];
    let payments: any[] = [];
    let gatePasses: any[] = [];

    if (this.executorOverride) {
      items = (await this.supabase.from("bill_items").select("*").eq("bill_id", id).order("position", { ascending: true })).data || [];
      branches = (await this.supabase.from("bill_branches").select("*").eq("bill_id", id).order("section_order", { ascending: true })).data || [];
      // Taken-back payments are loaded too, so the bill page can show them struck through;
      // every total leaves them out (recalculateBillFinancials skips isReversed).
      payments = (await this.supabase.from("payments").select("*").eq("bill_id", id).order("created_at", { ascending: true })).data || [];
      gatePasses = (await this.supabase.from("gate_passes").select("id").eq("bill_id", id)).data || [];
    } else {
      const results = await Promise.all([
        this.supabase.from("bill_items").select("*").eq("bill_id", id).order("position", { ascending: true }),
        this.supabase.from("bill_branches").select("*").eq("bill_id", id).order("section_order", { ascending: true }),
        this.supabase.from("payments").select("*").eq("bill_id", id).order("created_at", { ascending: true }),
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
    // Returned / damaged / missing pieces per item, as recorded on the delivery challans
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
      // The delivery challans hold the real return counts and the damage/missing records hold the charge decisions.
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

    // Older bills returned without delivery challans: their returns live only in the bill lines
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

    // Late: to-date passed (India date) and goods still out
    applyBillOverdue(bill);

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
    // A switched-off company makes no new bills. Old bills brought in from Excel keep their own number and are allowed.
    if (company.isActive === false && !data.billNumber) throw new Error("This company is switched off.");
    const dateError = getRentalDateError(data.rentalStartDate, data.rentalEndDate);
    if (dateError) throw new Error(dateError); // checked before a bill number is allocated

    const billDateForYear = data.billDate || indiaToday();
    const activeFinancialYear = data.billNumber ? null : await this.getFinancialYearForDate(billDateForYear);
    const billId = toValidUuid(data.id);
    const billNumber = data.handNumber
      ? await this.numberTypedByHand("bills", billId, data.handNumber)
      : data.billNumber || (await this.getNextDocumentNumber(data.companyId, "INVOICE", billDateForYear));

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

    const initialAdvance = round2(Number(data.advancePaid || 0));
    if (!Number.isFinite(initialAdvance) || initialAdvance < 0) throw new Error("The advance cannot be less than 0.");
    // More than the bill total would show money paid that is not owed
    if (initialAdvance > round2(financials.grandTotal)) {
      throw new Error(`The advance cannot be more than the bill total ${formatINR(financials.grandTotal)}.`);
    }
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
      customerPhone: String(data.customerPhone || "").trim(), // the column needs a value; empty when no phone
      customerAddress: data.customerAddress || "",
      customerGstin: data.customerGstin || null,
      footNotes: data.footNotes === undefined || data.footNotes === null ? null : cleanFootText(data.footNotes, "notes"),
      footTerms: data.footTerms === undefined || data.footTerms === null ? null : cleanFootText(data.footTerms, "terms"),
      shipToName: String(data.shipToName || "").trim().slice(0, 120) || null,
      shipToAddress: String(data.shipToAddress || "").trim().slice(0, 500) || null,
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
        // Hall / room typed for this item (kept with the line so it reaches the bill, PDF and delivery challan)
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
          : `The customer has not OK'd quotation ${quote.quotationNumber} yet. Press "Customer OK'd" first, then make the bill entry.`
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
      footNotes: footNotesForBill(quote),
      shipToName: quote.shipToName,
      shipToAddress: quote.shipToAddress,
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

    // 5. Update quotation status to CONVERTED. The bill's customer is found by the phone on the quotation, so the
    //    quotation is linked to the same customer as its bill.
    await this.updateQuotation(quoteId, {
      status: "CONVERTED",
      convertedBillId: bill.id,
      convertedBillNumber: bill.billNumber,
      convertedAt: new Date().toISOString(),
      ...(bill.customerId && bill.customerId !== quote.customerId ? { customerId: bill.customerId } : {}),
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
    // The bill page's "Place of Supply" box: keep both columns in step (printed header + delivery challan / alerts).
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

    const sentLines = payload.documentLines || payload.items;
    if (Array.isArray(sentLines)) {
      // Map previous lines to calculate idempotent stock delta
      const prevLinesMap = new Map<string, any>();
      const prevLines: any[] =
        bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : (bill.branches || []).flatMap((b) => b.items || []);
      for (const pl of prevLines) {
        if (pl.id) prevLinesMap.set(pl.id, pl);
        if (pl.productId && !prevLinesMap.has(`prod-${pl.productId}`)) prevLinesMap.set(`prod-${pl.productId}`, pl);
      }
      // Items, quantities and rates are fixed once the bill is made (the totals come from them): this save keeps
      // the saved item lines as they are and only takes each line's Note and Pickup place. Text-only note lines
      // can be added or edited.
      const usedPrev = new Set<any>();
      const rawLines: any[] = [];
      for (const raw of sentLines) {
        if (!raw || typeof raw !== "object") continue;
        if (raw.entryType === "note") {
          rawLines.push(raw);
          continue;
        }
        let prev = raw.id ? prevLinesMap.get(raw.id) : undefined;
        if (!prev && raw.productId) prev = prevLinesMap.get(`prod-${raw.productId}`);
        if (!prev || usedPrev.has(prev)) {
          throw new Error("Items cannot be changed here. Press Edit bill at the top of the bill.");
        }
        usedPrev.add(prev);
        rawLines.push({
          ...prev,
          notes: typeof raw.notes === "string" ? raw.notes : prev.notes,
          pickupLocation: typeof raw.pickupLocation === "string" ? raw.pickupLocation : prev.pickupLocation,
          deliveryLocation: typeof raw.deliveryLocation === "string" ? raw.deliveryLocation : prev.deliveryLocation,
        });
      }
      // An item line left out by the screen is kept, never dropped from the bill
      for (const pl of prevLines) {
        if (pl.entryType !== "note" && !usedPrev.has(pl)) rawLines.push({ ...pl });
      }

      // Once goods have left on a delivery challan, physical return quantities are owned by the formal return recording
      // (delivery challan items). This workspace save then only applies decisions, charges and notes, using the recorded
      // quantities, and never moves stock.
      const { data: billGatePasses } = await this.supabase.from("gate_passes").select("id").eq("bill_id", billId);
      const dispatchedBill = Boolean(billGatePasses && billGatePasses.length > 0);
      const recordedByProduct = new Map<string, ReturnCounts>();
      const gatePassCounts: ReturnCounts = { good: 0, damaged: 0, missing: 0 };
      if (dispatchedBill) {
        const { data: gpItemRows } = await this.supabase
          .from("gate_pass_items")
          .select("product_id, quantity_returned, quantity_damaged, quantity_missing")
          .in("gate_pass_id", (billGatePasses as any[]).map((g) => g.id));
        for (const r of gpItemRows || []) {
          gatePassCounts.good += Number(r.quantity_returned || 0);
          gatePassCounts.damaged += Number(r.quantity_damaged || 0);
          gatePassCounts.missing += Number(r.quantity_missing || 0);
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

        // The line "Note" box is the line's own note. It never replaces what was written about damaged or missing pieces.
        const prevLine = (raw.id && prevLinesMap.get(raw.id)) || (raw.productId && prevLinesMap.get(`prod-${raw.productId}`)) || null;
        verifiedLines.push({
          ...raw,
          quantity: dispatched,
          quantityPhysicallyReturned: physicalReturned,
          quantityReturnedGood: returnedGood,
          returnedGoodQuantity: returnedGood,
          quantityDamaged: damaged,
          quantityMissing: missing,
          damageNotes: prevLine?.damageNotes || "",
          missingNotes: prevLine?.missingNotes || "",
          damageChargeDecision: "NO_CHARGE",
          damageChargeAmount: 0,
          missingChargeDecision: "NO_CHARGE",
          missingChargeAmount: 0,
        });
      }

      // The bill's counts are the delivery challans' own: an item taken off the bill can still have damaged pieces there
      if (dispatchedBill) {
        totalGood = gatePassCounts.good;
        totalDamaged = gatePassCounts.damaged;
        totalMissing = gatePassCounts.missing;
      }

      // Damaged / missing records are made when the goods come back (one per return, with that day's date).
      // This save only changes the decision (Charge customer / No charge) and the amount on those records;
      // it never rebuilds, merges or re-dates them.
      if (dispatchedBill) {
        const decisions = new Map<string, { decision?: string; amount?: unknown }>();
        for (const d of Array.isArray(payload.incidentDecisions) ? payload.incidentDecisions : []) {
          if (d && typeof d.id === "string") decisions.set(d.id, d);
        }
        for (const inc of bill.incidents || []) {
          const d = decisions.get(inc.id);
          const next = { ...inc };
          if (d) {
            const amount = round2(Math.max(0, Number(d.amount) || 0));
            if (d.decision === "NO_CHARGE") {
              next.chargeApprovalStatus = "NO_CHARGE";
              next.finalApprovedCharge = 0;
            } else if (d.decision === "ADD_CHARGE") {
              // "Charge customer" with no amount typed yet is still undecided, so the bill cannot be finished at ₹0 by mistake
              next.chargeApprovalStatus = amount > 0 ? "ADD_CHARGE" : "PENDING_DECISION";
              next.proposedCharge = amount;
              next.finalApprovedCharge = amount > 0 ? amount : 0;
            } else if (d.decision === "PENDING_DECISION") {
              next.chargeApprovalStatus = "PENDING_DECISION";
              next.finalApprovedCharge = 0;
            }
          }
          incidents.push(next);
        }
        const charges = chargesFromIncidents(incidents);
        approvedDamages = charges.damage;
        approvedMissing = charges.missing;
        // Show each line's decision from those records
        applyRecordedReturnsToLines(verifiedLines, recordedByProduct, incidents).forEach((l, i) => {
          verifiedLines[i] = l;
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
      // Extra days rent is added only through Change bill (worked out from the extra days), never typed here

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
    }
    // Damage charges come only from the damaged/missing records (decisions above); a save never replaces those records
    // or types the totals directly.

    const updated = await this.updateBill(billId, updates, actorId);
    // The saved row only knows ISSUED/PAID; the rental stage (goods out, part
    // back...) is worked out from delivery challans. Keep it, or the page would go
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

  /** Finish bill. The bill is locked while it is checked and changed, so a payment or a second press waits for this one. */
  async closeBill(billId: string, payload: any = {}, actor?: any): Promise<Bill> {
    if (this.executorOverride) return this.executeCloseBill(billId, payload, actor);
    return this.withTransaction((txStore) => txStore.executeCloseBill(billId, payload, actor));
  }

  async executeCloseBill(billId: string, payload: any = {}, actor?: any): Promise<Bill> {
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
    if (!bill) throw new Error(`Bill ${billId} not found`);

    // Already finished (pressed twice): nothing to do, and no second line in the history
    if (bill.status === "CLOSED") {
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
        "Some damaged or missing goods still need a decision. Under \"Damage charges\" on the bill page, choose Charge customer or No charge for each, then press Finish bill."
      );
    }

    // Every dispatched unit must be accounted for (returned good, damaged or missing) before the bill can be closed
    const billGatePasses = await this.getGatePassesByBillId(billId);
    const hasGoodsLines = (bill.branches || []).some((b) =>
      (b.items || []).some((it) => (it.entryType || "product") !== "note" && it.productId && Number(it.quantity || 0) > 0)
    );
    // (an old bill from Import old records never has delivery challans: its goods came back long ago)
    if (hasGoodsLines && (billGatePasses || []).length === 0 && !isImportedBill(bill)) {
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
        `Some goods are still out (${outstandingGoods.join(", ")}). Record them under "Goods coming back" (came back OK, damaged or missing) first, then press Finish bill.`
      );
    }

    // A security deposit is the customer's money: it must go back before the bill is finished
    const depositHeld = round2(Number(bill.securityDepositHeld || 0));
    if (depositHeld > 0.005) {
      throw new Error(
        `Give the deposit back first. ${formatINR(depositHeld)} security deposit is held on this bill (Payments → Give deposit back).`
      );
    }

    // Money the customer paid above the bill is theirs: give it back before finishing
    const extraPaid = round2(Number(bill.customerCredit || 0));
    if (extraPaid > 0.005) {
      throw new Error(
        `The customer paid ${formatINR(extraPaid)} more than this bill. Give it back first (Payments → Give money back), then press Finish bill.`
      );
    }

    // Money is taken in the bill's Payments panel, never here. Only the owner or admin may finish with money still due
    // (the close route lets allowOutstandingClose / forceClose through for them only).
    if (bill.balanceDue > 0.005 && !payload.allowOutstandingClose && !payload.forceClose) {
      throw new Error(
        `Take the payment first. ${formatINR(bill.balanceDue)} is still to pay on this bill (Payments → Take payment).`
      );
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
        actionLabel: "Bill finished",
        actor: resolvedActor,
        details: {
          summary: `Bill #${bill.billNumber} finished by ${resolvedActor.name} (${resolvedActor.role})`,
          closureNotes: payload.notes || "Bill finished",
          finalGrandTotal: bill.grandTotal,
          balanceLeftUnpaid: bill.balanceDue > 0.005 ? bill.balanceDue : 0,
        },
      });
    } catch (auditErr) {
      console.error("[closeBill] Failed to record audit log:", auditErr);
      if (this.executorOverride) throw auditErr;
    }

    return updated;
  }

  /**
   * Cancels a bill entry. Allowed only while nothing has left the godown and no money has been
   * received, so cancelling never has to undo stock or payments. A quotation the bill was made
   * from goes back to ACCEPTED so it can be transferred to a new bill entry again.
   */
  async cancelBill(billId: string, reason: string, actor?: any): Promise<Bill> {
    if (this.executorOverride) return this.executeCancelBill(billId, reason, actor);
    return this.withTransaction((txStore) => txStore.executeCancelBill(billId, reason, actor));
  }

  async executeCancelBill(billId: string, reason: string, actor?: any): Promise<Bill> {
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 3) throw new Error("Please enter a reason for cancelling this bill.");

    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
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
      throw new Error("Goods have already gone out on this bill, so it cannot be cancelled. Record them under \"Goods coming back\" when they return.");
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
        .eq("id", bill.sourceQuotationId)
        .neq("status", "CANCELLED");
      if (quoteError) {
        console.error("[cancelBill] Could not reopen source quotation:", quoteError);
        if (this.executorOverride) throw new Error(friendlyDbError("opening the quotation again", quoteError));
      }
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
      if (this.executorOverride) throw auditErr;
    }

    return updated;
  }

  /**
   * Owner / admin: delete a finished bill. It moves to Cancelled bills with the reason (the bill number stays
   * used, as GST needs), every payment on it is taken back so it no longer counts as money received, and
   * stock is not changed (the goods went out and came back, and that stays in the stock history).
   */
  async deleteFinishedBill(billId: string, reason: string, actor?: any): Promise<Bill> {
    return this.withTransaction((txStore) => txStore.executeDeleteFinishedBill(billId, reason, actor));
  }

  async executeDeleteFinishedBill(billId: string, reason: string, actor?: any): Promise<Bill> {
    const why = String(reason || "").trim();
    if (why.length < 3) throw new Error("Please write why this bill is being deleted.");
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CANCELLED") throw new Error("This bill is already deleted.");
    const resolvedActor = this.resolveActor(actor);

    // Pieces of this bill that are still out go back to stock (goods that came back are in stock already)
    const passes = await this.getGatePassesByBillId(billId);
    const stillOut = [...sentCountsByProduct(passes)]
      .map(([productId, counts]) => ({ productId, name: counts.name, ...sentPiecesToTakeOff(counts, 0) }))
      .filter((t) => t.toStock > 0)
      .map((t) => ({ ...t, alreadyBack: 0 }));
    const stockWords: string[] = [];
    if (stillOut.length > 0) await this.takeSentPiecesOff(bill, passes, stillOut, stockWords);

    // Take back every payment on the bill (no "opened again": the bill is being deleted)
    const live = (await this.getPayments(billId)).filter((p) => !p.isReversed);
    if (live.length > 0) {
      const { error: upErr } = await this.supabase
        .from("payments")
        .update({
          is_reversed: true,
          reversed_at: new Date().toISOString(),
          reversal_reason: `Bill deleted: ${why} (by ${resolvedActor.name})`,
        })
        .in("id", live.map((p) => p.id));
      if (upErr) throw new Error(friendlyDbError("taking back the payments", upErr));
    }
    this.recalculateBillFinancials(bill, await this.getPayments(billId));
    const updated = await this.updateBill(
      billId,
      {
        status: "CANCELLED",
        cancelReason: `Deleted: ${why}`,
        cancelledAt: new Date().toISOString(),
        cancelledBy: resolvedActor?.name || null,
        amountPaid: bill.amountPaid,
        advancePaid: bill.advancePaid,
        securityDepositHeld: bill.securityDepositHeld,
        balanceDue: bill.balanceDue,
        customerCredit: bill.customerCredit,
        paymentStatus: bill.paymentStatus,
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
        .eq("id", bill.sourceQuotationId)
        .neq("status", "CANCELLED");
      if (quoteError) {
        console.error("[deleteFinishedBill] Could not reopen source quotation:", quoteError);
        if (this.executorOverride) throw new Error(friendlyDbError("opening the quotation again", quoteError));
      }
    }

    const moneyIn = round2(
      live
        .filter((p) => !["SECURITY_DEPOSIT", "DEPOSIT_REFUND", "TDS"].includes(String(p.paymentType)))
        .reduce((sum, p) => sum + (p.paymentType === "REFUND" ? -1 : 1) * Number(p.amount || 0), 0)
    );
    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "BILL_DELETED",
      actionLabel: "Bill deleted",
      actor: resolvedActor,
      details: {
        summary:
          `Bill #${bill.billNumber} (${formatINR(bill.grandTotal)}) deleted by ${resolvedActor.name} (${resolvedActor.role}).` +
          (live.length > 0 ? ` ${live.length} payment entr${live.length === 1 ? "y" : "ies"} taken back (${formatINR(moneyIn)} received).` : "") +
          (stillOut.length > 0 ? ` ${stillOut.reduce((s, t) => s + t.toStock, 0)} pieces that were out are back in stock.` : " Stock not changed."),
        reason: why,
        grandTotal: bill.grandTotal,
        paymentsTakenBack: live.map((p) => p.paymentNumber),
      },
    });
    return updated;
  }

  async reopenBill(billId: string, reason?: string, actor?: any): Promise<Bill> {
    if (this.executorOverride) return this.executeReopenBill(billId, reason, actor);
    return this.withTransaction((txStore) => txStore.executeReopenBill(billId, reason, actor));
  }

  async executeReopenBill(billId: string, reason?: string, actor?: any): Promise<Bill> {
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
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
          actionLabel: "Bill opened again",
          actor: resolvedActor,
          details: {
            summary: `Bill #${bill.billNumber} opened again by ${resolvedActor.name} (${resolvedActor.role})`,
            reason: reason || "Opened again to correct a mistake",
          },
        });
      } catch (auditErr) {
        console.error("[reopenBill] Failed to record audit log:", auditErr);
        if (this.executorOverride) throw auditErr;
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
    // TDS cut by the customer settles the bill like a payment; money given back (REFUND) comes off what was paid
    const notRent = (t: string) => t === "SECURITY_DEPOSIT" || t === "DEPOSIT_REFUND" || t === "ADVANCE" || t === "REFUND";
    const givenBack = activePayments.filter((p) => p.paymentType === "REFUND").reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const regularPayments = round2(
      activePayments.filter((p) => !notRent(p.paymentType)).reduce((sum, p) => sum + Number(p.amount || 0), 0) - givenBack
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

  /**
   * "Change bill": move the to-date later and/or add extra days. The extra days rent is worked out here
   * (every item line: quantity × rate per day × extra days; GST is added on top when the bill has GST),
   * so the bill page only shows it. With `preview: true` nothing is saved and the changed bill is returned
   * with `amendPreview`, so the screen can show the amounts before the change is saved.
   */
  async amendBill(
    billId: string,
    amendment: { reason?: string; changes?: any; preview?: boolean; [key: string]: any },
    actorId?: any
  ): Promise<Bill & { amendPreview?: { extraDays: number; rentPerDay: number; extraRent: number; extraGst: number; newToDate: string | null } }> {
    if (this.executorOverride || amendment?.preview) {
      return this.executeAmendBill(billId, amendment, actorId);
    }
    return this.withTransaction((txStore) => txStore.executeAmendBill(billId, amendment, actorId));
  }

  private async executeAmendBill(
    billId: string,
    amendment: { reason?: string; changes?: any; preview?: boolean; [key: string]: any },
    actorId?: any
  ): Promise<Bill & { amendPreview?: { extraDays: number; rentPerDay: number; extraRent: number; extraGst: number; newToDate: string | null } }> {
    const preview = Boolean(amendment?.preview);
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) && !preview });
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CLOSED") {
      throw new Error("This bill is finished, so it cannot be changed. The owner or admin can open it again first (More → Open again).");
    }
    if (bill.status === "CANCELLED") {
      throw new Error("This bill is cancelled, so it cannot be changed.");
    }
    const legacy: any = amendment.changes || {};
    if (legacy.totalDispatched !== undefined && legacy.totalDispatched !== bill.totalDispatched) {
      throw new Error("The goods sent cannot be changed here. Use Send goods, or Goods coming back when they return.");
    }
    // Extra rent is never typed by hand: it always comes from the extra days
    if (Number(amendment.additionalCharges) > 0 || legacy.additionalRentalCharges !== undefined || legacy.lateFeeCharges !== undefined) {
      throw new Error("Extra days rent is worked out from the extra days. Type the new return date or the extra days only.");
    }

    const actor = this.resolveActor(actorId || legacy.actor);
    const isDate = (v: string) => {
      const ms = Date.parse(`${v}T00:00:00Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v;
    };
    const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const fromDate = String(bill.rentalStartDate || "").slice(0, 10);
    const toDateNow = String(bill.expectedReturnDate || bill.rentalEndDate || "").slice(0, 10);

    // Extra days: a whole number, 0 or more
    let extraDays = 0;
    const rawDays = amendment.additionalRentalDays;
    if (rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== "") {
      const n = Number(rawDays);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) throw new Error("Extra days must be a whole number, like 1 or 2.");
      if (n > 366) throw new Error("That is too many extra days. Check the number.");
      extraDays = n;
    }

    // New to-date: never before the from-date, and only later than the current to-date (this adds days, it does not remove them)
    const rawTo = String(amendment.newExpectedReturnDate || legacy.expectedReturnDate || legacy.rentalEndDate || "").trim().slice(0, 10);
    let newTo = "";
    if (rawTo && rawTo !== toDateNow) {
      if (!isDate(rawTo)) throw new Error("Type a correct new return date.");
      if (fromDate && rawTo < fromDate) throw new Error(`The new return date cannot be before the function date (${fromDate}).`);
      if (toDateNow && rawTo < toDateNow) {
        throw new Error(`The new return date cannot be before the current return date (${toDateNow}). Extra days only moves it later.`);
      }
      newTo = rawTo;
    }
    if (newTo && toDateNow) {
      const daysFromDate = calculateRentalDays(toDateNow, newTo);
      if (extraDays > 0 && extraDays !== daysFromDate) {
        throw new Error(`The new return date adds ${daysFromDate} day${daysFromDate === 1 ? "" : "s"}, but Extra days says ${extraDays}. Change one of them.`);
      }
      extraDays = daysFromDate;
    } else if (!newTo && extraDays > 0 && toDateNow) {
      newTo = addDays(toDateNow, extraDays);
    }

    // Rent for one more day: every item line, quantity × rate per day
    const lines: any[] =
      bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : (bill.branches || []).flatMap((b) => b.items || []);
    const rentPerDay = round2(
      lines
        .filter((l) => (l.entryType || "product") !== "note")
        .reduce((sum, l) => sum + Math.max(0, Number(l.quantity) || 0) * Math.max(0, Number(l.unitPrice) || 0), 0)
    );
    const extraRent = round2(rentPerDay * extraDays);
    const extraGst = round2((extraRent * billTaxRatePercent(bill)) / 100);

    const changeNote = typeof amendment.notes === "string" ? amendment.notes.trim() : "";
    if (!newTo && extraDays === 0 && !changeNote && legacy.notes === undefined) {
      throw new Error("Nothing to change. Choose a new return date or type the extra days.");
    }
    const reason = String(amendment.reason || "").trim();
    if (!preview && !reason) throw new Error("Please write why you are changing this bill.");

    const c: any = {};
    if (newTo) {
      c.expectedReturnDate = newTo;
      c.previousToDate = toDateNow || null;
    }
    if (extraDays > 0) {
      c.extraDays = extraDays;
      // Running total: the bill reads its extra days from the latest change that has this
      c.additionalRentalDays = Number(bill.additionalRentalDays || 0) + extraDays;
      c.extraDaysRent = extraRent;
      c.additionalRentalCharges = round2(Number(bill.additionalRentalCharges || 0) + extraRent);
    }
    if (changeNote) c.note = changeNote;
    if (legacy.notes !== undefined) c.notes = legacy.notes;

    if (!bill.amendments) bill.amendments = [];
    const amendmentRecord: BillAmendment = {
      id: crypto.randomUUID(),
      billId,
      amendmentNumber: bill.amendments.length + 1,
      reason: reason || "Extra days",
      changes: JSON.parse(JSON.stringify(c)),
      createdAt: new Date().toISOString(),
      authorizedBy: actor.name,
    };
    bill.amendments.push(amendmentRecord);

    // The rent days on the lines stay as they are; the extra days are their own "Extra days rent" line
    if (newTo) {
      bill.expectedReturnDate = newTo;
      bill.rentalEndDate = newTo;
    }
    if (c.notes !== undefined) bill.notes = c.notes;
    if (c.additionalRentalDays !== undefined) bill.additionalRentalDays = Number(c.additionalRentalDays);
    if (c.additionalRentalCharges !== undefined) bill.additionalRentalCharges = Number(c.additionalRentalCharges);

    const payments = await this.getPayments(billId);
    this.recalculateBillFinancials(bill, payments);

    if (preview) {
      bill.amendments.pop();
      return Object.assign(bill, {
        amendPreview: { extraDays, rentPerDay, extraRent, extraGst, newToDate: newTo || toDateNow || null },
      });
    }

    const updatedBill = await this.updateBill(billId, bill, actor);

    // The delivery challans carry the return date too (printed for the staff collecting the goods)
    if (newTo) {
      const { error: gpErr } = await this.supabase.from("gate_passes").update({ expected_return_date: newTo }).eq("bill_id", billId);
      if (gpErr) throw new Error(friendlyDbError("updating the return date on the delivery challan", gpErr));
    }

    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "BILL_AMENDED",
      actionLabel: `Bill changed (#${amendmentRecord.amendmentNumber})`,
      actor,
      details: {
        summary:
          `Bill #${bill.billNumber} changed: ${amendmentRecord.reason}` +
          (newTo ? `. Return by ${toDateNow || "-"} → ${newTo}` : "") +
          (extraDays > 0 ? `. ${extraDays} extra day${extraDays === 1 ? "" : "s"}, extra days rent ${formatINR(extraRent)}` : ""),
        amendmentNumber: amendmentRecord.amendmentNumber,
        reason: amendmentRecord.reason,
        changes: amendmentRecord.changes,
        newValues: {
          grandTotal: bill.grandTotal,
          balanceDue: bill.balanceDue,
        },
      },
    });

    return updatedBill;
  }

  /**
   * "Edit bill" on a saved bill: any part of an item line (item, size, place, note, how many, days, rate), new and removed
   * lines, note lines, the order of the lines, the bill's dates, charges, discount and company.
   * The totals are worked out again from the lines, the same way as when the bill was made.
   *
   * `lines` is what the bill should look like afterwards, so saving the same thing twice (a double press, or a retry after
   * a lost reply) changes nothing the second time: every line has an id, a new line brings its own.
   * With `fullList` the list holds the note lines too and its order is saved; without it, note lines and order stay.
   *
   * Fewer pieces on the bill than were sent: the pieces come off the delivery challans too, and pieces still out go back to
   * stock. That needs `putSentBack` (the person said yes to it). Damaged and missing pieces stay on the delivery challan.
   */
  async changeBillItems(billId: string, input: ChangeBillInput, actorId?: any): Promise<Bill> {
    // Everything of one press on Save changes is saved, or nothing
    const save = async (store: SupabaseStore) => {
      const saved = await store.executeChangeBillItems(billId, input, actorId);
      return input.parties ? store.changeBillParties(billId, { ...input.parties, allowFinished: input.allowFinished }, actorId) : saved;
    };
    return this.executorOverride ? save(this) : this.withTransaction((txStore) => save(txStore));
  }

  private async executeChangeBillItems(billId: string, input: ChangeBillInput, actorId?: any): Promise<Bill> {
    const actor = this.resolveActor(actorId);
    const bill = await this.getBill(billId, { forUpdate: Boolean(this.executorOverride) });
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CANCELLED") throw new Error("This bill is cancelled, so it cannot be changed.");
    // A finished bill can be edited by the owner or admin only. It stays finished while it is still fully paid.
    const wasFinished = ["CLOSED", "SETTLED", "PAID"].includes(String(bill.status));
    if (wasFinished && !input?.allowFinished) throw new Error("Only the owner or admin can edit a finished bill.");
    // An old bill from Import old records has no delivery challans, so editing it never moves stock
    if (isImportedBill(bill) && !input?.allowFinished) throw new Error("Only the owner or admin can edit an old bill.");

    const sent = Array.isArray(input?.lines) ? input.lines : null;
    if (!sent) throw new Error("No items were sent. Press Edit bill again.");
    const fullList = input.fullList === true;

    // Dates: the bill date and the Date. The last day follows from the Days on the item lines (worked out below)
    const askedDate = (v: unknown, name: string): string | undefined => {
      const d = String(v ?? "").trim().slice(0, 10);
      if (!d) return undefined;
      if (!isRealDate(d)) throw new Error(`Type a correct ${name}.`);
      return d;
    };
    const datesBefore = billDatesNow(bill);
    const billDateBefore = String(bill.billDate || "").slice(0, 10);
    const billDate = askedDate(input.dates?.billDate, "bill date") || billDateBefore;
    const askedFrom = askedDate(input.dates?.fromDate, "date");
    const askedTo = askedDate(input.dates?.toDate, "to date");
    if (billDate !== billDateBefore && isRealDate(billDateBefore)) {
      const year = billYearOf(billDateBefore);
      if (billDate < year.start || billDate > year.end) {
        throw new Error(
          `Bill number ${bill.billNumber} is for the year ${year.label}, so the bill date must be from ${plainDate(year.start)} to ${plainDate(year.end)}.`
        );
      }
    }
    // With one Date the last day follows it, so only a to date that was sent (by an older page) can be wrong
    const newFrom = askedFrom || datesBefore.from;
    if (askedTo && newFrom && askedTo < newFrom && (newFrom !== datesBefore.from || askedTo !== datesBefore.to)) {
      throw new Error("The to date cannot be before the from date.");
    }
    const rawExtra = input.dates?.extraDays;
    const askedExtra = rawExtra === undefined || rawExtra === null || String(rawExtra).trim() === "" ? undefined : Number(rawExtra);
    if (askedExtra !== undefined && (!Number.isInteger(askedExtra) || askedExtra < 0 || askedExtra > 366)) {
      throw new Error("Extra days must be a whole number, like 1 or 2.");
    }
    if (askedExtra && datesBefore.extraDays === 0) throw new Error('To add extra days, use "Add extra days" on the bill page.');
    // A page opened before there was one Date still sends its own to date
    let dates = askedTo ? billDatesAfterEdit(bill, { from: askedFrom, to: askedTo }) : { ...datesBefore, changed: false };

    const prevLines: any[] =
      bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : (bill.branches || []).flatMap((b) => b.items || []);
    const prevById = new Map<string, any>();
    const prevNotes = new Map<string, any>();
    for (const l of prevLines) if (l?.id) (l.entryType === "note" ? prevNotes : prevById).set(String(l.id), l);
    const billDaysBefore = datesBefore.days;
    const billDays = dates.days;

    const checkQty = (q: unknown, name: string) => {
      const n = Number(q);
      if (!Number.isInteger(n) || n < 1) throw new Error(`Type a whole number of 1 or more for ${name}.`);
      if (n > 1_000_000) throw new Error(`That number is too big for ${name}. Type 1,000,000 or less.`);
      return n;
    };
    const checkRate = (r: unknown, name: string) => {
      const n = round2(Number(r));
      if (!Number.isFinite(n) || n < 0) throw new Error(`Type a rate of ₹0 or more for ${name}.`);
      if (n > 10_000_000) throw new Error(`The rate for ${name} is too big. Check the number.`);
      return n;
    };
    // Days of one item line; left out, the line keeps its days (a new line gets the bill's days)
    const checkDays = (d: unknown, fallback: number, name: string) => {
      if (d === undefined || d === null || String(d).trim() === "") return fallback;
      const n = Number(d);
      if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error(`Type the days for ${name} as a whole number from 1 to 365.`);
      return n;
    };
    // Size, place and note: left out = stays as it is, empty = cleared
    const checkText = (v: unknown, fallback: string | null, max: number, what: string, name: string): string | null => {
      if (v === undefined || v === null) return fallback;
      const t = String(v).trim();
      if (t.length > max) throw new Error(`The ${what} for ${name} is too long. Use ${max} letters or less.`);
      return t || null;
    };
    const textOf = (v: unknown) => String(v ?? "").trim();

    // Every line of the bill after the change. A line already on the bill is matched by its id; choosing another item on
    // it swaps the item (pieces of the old item that were sent then come off, below).
    const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
    // A note typed on the bill page has an id like "note-1766900000000-ab12": it always gets the same proper id here, so
    // the same save sent twice still finds its line
    const properId = (id: string) => {
      if (isUuid(id)) return id;
      const h = crypto.createHash("sha256").update(`${billId}:${id}`).digest("hex");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    };
    const lineIdOf = (v: unknown) => {
      const id = v ? String(v) : "";
      return !id || prevById.has(id) || prevNotes.has(id) ? id : properId(id);
    };
    const newIds = sent.map((r: any) => lineIdOf(r?.id)).filter((id: string) => isUuid(id) && !prevById.has(id) && !prevNotes.has(id));
    const usedElsewhere = new Set<string>();
    if (newIds.length > 0) {
      const { data: taken, error } = await this.supabase.from("bill_items").select("id, bill_id").in("id", newIds);
      if (error) throw new Error(friendlyDbError("reading the bill's items", error));
      for (const r of taken || []) if (String(r.bill_id) !== String(billId)) usedElsewhere.add(String(r.id));
    }
    const seen = new Set<string>();
    const newLineId = (id: string) => (isUuid(id) && !usedElsewhere.has(id) ? id : crypto.randomUUID());
    const listed: any[] = [];
    for (const raw of sent) {
      if (!raw || typeof raw !== "object") continue;
      const id = lineIdOf(raw.id);
      if (id && seen.has(id)) continue; // the same line sent twice in one list
      if (id) seen.add(id);
      if (raw.entryType === "note") {
        if (!fullList) continue;
        const text = textOf(raw.text);
        if (!text) continue; // an emptied note line is a removed one
        if (text.length > 1000) throw new Error("That note is too long. Use 1000 letters or less.");
        const prev = prevNotes.get(id);
        listed.push(
          prev
            ? { ...prev, text, itemName: text }
            : { id: newLineId(id), entryType: "note", text, itemName: text, productId: "", sizeSpec: "", quantity: 0, days: 0, unitPrice: 0, amount: 0, notes: null, deliveryLocation: null }
        );
        continue;
      }
      const prev = id ? prevById.get(id) : undefined;
      const productId = raw.productId ? String(raw.productId) : "";
      if (prev && (!productId || productId === String(prev.productId || ""))) {
        const name = prev.itemName || "this item";
        const quantity = checkQty(raw.quantity, name);
        const unitPrice = checkRate(raw.unitPrice, name);
        const daysBefore = Math.max(1, Number(prev.days || billDaysBefore));
        // Days left out: a line that had the bill's days follows the bill's new days
        const days = checkDays(raw.days, daysBefore === billDaysBefore ? billDays : daysBefore, name);
        const sameMoney = quantity === Number(prev.quantity) && unitPrice === round2(Number(prev.unitPrice)) && days === daysBefore;
        const next = {
          ...prev,
          quantity,
          unitPrice,
          days,
          // A line whose numbers did not change keeps its amount (an old imported bill can have its own)
          amount: sameMoney && Number.isFinite(Number(prev.amount)) ? Number(prev.amount) : round2(quantity * days * unitPrice),
          sizeSpec: checkText(raw.sizeSpec, prev.sizeSpec ?? null, 100, "size", name),
          notes: checkText(raw.notes, prev.notes ?? null, 500, "note", name),
          deliveryLocation: checkText(raw.deliveryLocation, prev.deliveryLocation ?? null, 200, "place", name),
        };
        for (const k of ["sizeSpec", "notes", "deliveryLocation"] as const) if (textOf(next[k]) === textOf(prev[k])) next[k] = prev[k];
        listed.push(next);
        continue;
      }
      if (!productId) throw new Error("Choose the item for every new line.");
      const product = await this.getProduct(productId);
      if (!product) throw new Error("One of the new items was not found. Choose it again.");
      if (product.isActive === false) throw new Error(`${product.name} is marked "Not in use". Choose another item.`);
      const name = product.name;
      const quantity = checkQty(raw.quantity, name);
      const unitPrice = checkRate(raw.unitPrice, name);
      const days = checkDays(raw.days, billDays, name);
      listed.push({
        id: prev ? id : newLineId(id),
        entryType: "product",
        ...(prev ? { position: prev.position, itemOrder: prev.itemOrder } : {}),
        productId: product.id,
        itemName: product.name,
        sizeSpec: checkText(raw.sizeSpec, product.sizeSpec || "", 100, "size", name) || "",
        quantity,
        days,
        unitPrice,
        amount: round2(quantity * days * unitPrice),
        notes: checkText(raw.notes, prev?.notes ?? null, 500, "note", name),
        deliveryLocation: checkText(raw.deliveryLocation, (prev ? prev.deliveryLocation : bill.deliveryLocation || bill.placeOfSupply) || null, 200, "place", name),
      });
    }

    // Final order: the list's own order, or (an older screen) the bill's order with the new items at the end
    let nextLines: any[];
    if (fullList) {
      nextLines = listed.map((l, i) => ({ ...l, position: i + 1, itemOrder: i + 1 }));
    } else {
      const byId = new Map(listed.map((l) => [String(l.id), l]));
      nextLines = [];
      for (const l of prevLines) {
        if (l?.entryType === "note") nextLines.push(l);
        else if (l?.id && byId.has(String(l.id))) nextLines.push(byId.get(String(l.id)));
      }
      let pos = prevLines.reduce((m, l) => Math.max(m, Number(l?.position || 0)), 0);
      for (const l of listed) if (!prevById.has(String(l.id))) nextLines.push({ ...l, position: ++pos, itemOrder: pos });
    }
    const nextById = new Map<string, any>(nextLines.map((l) => [String(l.id), l]));
    const productLines = nextLines.filter((l) => l.entryType !== "note");
    if (productLines.length === 0) throw new Error("A bill needs at least one item. To drop every item, cancel the bill instead.");

    // Hall, function and delivery
    const asked = input.event || {};
    const eventBefore = {
      place: textOf(bill.placeOfSupply || bill.deliveryLocation),
      eventName: textOf(bill.eventName),
      deliveryDate: textOf(bill.deliveryDate).slice(0, 10),
      deliveryTime: textOf(bill.deliveryTime).slice(0, 5),
    };
    const event = {
      place: asked.place === undefined ? eventBefore.place : checkText(asked.place, null, 200, "place", "this bill") || "",
      eventName: asked.eventName === undefined ? eventBefore.eventName : checkText(asked.eventName, null, 200, "function name", "this bill") || "",
      deliveryDate: asked.deliveryDate === undefined ? eventBefore.deliveryDate : askedDate(asked.deliveryDate, "delivery date") || "",
      deliveryTime: asked.deliveryTime === undefined ? eventBefore.deliveryTime : textOf(asked.deliveryTime).slice(0, 5),
    };
    if (event.deliveryTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(event.deliveryTime)) throw new Error("Type a correct delivery time.");
    const placeChanged = event.place !== eventBefore.place;
    // Items that were at the old hall go to the new one; an item with a place of its own (Stage, Entrance) keeps it
    if (placeChanged) {
      nextLines = nextLines.map((l) =>
        l.entryType !== "note" && (!textOf(l.deliveryLocation) || textOf(l.deliveryLocation) === eventBefore.place)
          ? { ...l, deliveryLocation: event.place || null }
          : l
      );
    }

    // One Date: the rental runs for the longest Days on the item lines
    if (!askedTo) {
      const longest = (ls: any[]) => longestLineDays(ls.map((l) => ({ entryType: l?.entryType, days: l?.days || billDaysBefore })));
      dates = billDatesFromDays(bill, {
        from: askedFrom,
        longestBefore: longest(prevLines),
        longestNow: longest(nextLines),
        extraDays: askedExtra,
      });
    }

    // Pieces already sent that are no longer on the bill
    const gatePasses = await this.getGatePassesByBillId(billId);
    const gpIds = gatePasses.map((g) => g.id);
    const sentCounts = sentCountsByProduct(gatePasses);
    const takeOff: { productId: string; name: string; sent: number; toStock: number; alreadyBack: number }[] = [];
    for (const [productId, counts] of sentCounts) {
      const onBill = productLines.filter((l) => String(l.productId || "") === productId).reduce((x, l) => x + Number(l.quantity || 0), 0);
      const t = sentPiecesToTakeOff(counts, onBill);
      if (t.toStock + t.alreadyBack > 0) takeOff.push({ productId, name: counts.name, sent: counts.sent, toStock: t.toStock, alreadyBack: t.alreadyBack });
    }
    const needYes = takeOff.filter((t) => t.toStock > 0);
    if (needYes.length > 0 && input.putSentBack !== true) throw new SentItemsError(needYes);

    // Charges and discount (left as they are when the screen does not send them)
    const ch = input?.charges && typeof input.charges === "object" ? input.charges : null;
    const money = (v: unknown, name: string) => {
      const n = round2(Number(v ?? 0));
      if (!Number.isFinite(n) || n < 0) throw new Error(`Type ${name} as ₹0 or more.`);
      if (n > 10_000_000) throw new Error(`${name} is too big. Check the number.`);
      return n;
    };
    const oldCharges = {
      transport: round2(Number(bill.transportCharges || 0)),
      loading: round2(Number(bill.loadingCharges || 0)),
      labor: round2(Number(bill.laborCharges || 0)),
      other: round2(Number(bill.otherCharges || 0)),
      discount: round2(Number(bill.discountAmount || 0)),
      names: cleanExtraCharges(bill.extraCharges).map((c) => `${c.label} ${c.amount}`).join("|"),
    };
    const transport = ch && ch.transportCharges !== undefined ? money(ch.transportCharges, "To and Fro Transport Charges") : oldCharges.transport;
    const loading = ch && ch.loadingCharges !== undefined ? money(ch.loadingCharges, "Loading and Unloading Charges") : oldCharges.loading;
    const labor = ch && ch.laborCharges !== undefined ? money(ch.laborCharges, "Labour") : oldCharges.labor;
    let extraCharges = cleanExtraCharges(bill.extraCharges);
    let other = oldCharges.other;
    if (ch && Array.isArray(ch.extraCharges)) {
      for (const c of ch.extraCharges) money(c?.amount, String(c?.label || "Other charges").trim() || "Other charges");
      extraCharges = cleanExtraCharges(ch.extraCharges);
      other = extraChargesTotal(extraCharges);
    }
    const discount = ch && ch.discountAmount !== undefined ? money(ch.discountAmount, "Discount") : oldCharges.discount;

    // Billed by another company: its own GST type, its own state (CGST+SGST or IGST) and the next number in its series.
    // Company rows are locked before stock, in a fixed order, the same as when goods are sent or come back.
    const companyChanges = Boolean(input?.companyId) && String(input.companyId) !== String(bill.companyId);
    if (this.executorOverride) {
      const lockIds = new Set<string>();
      if (companyChanges) lockIds.add(String(input.companyId));
      if (takeOff.length > 0 && bill.companyId) lockIds.add(String(bill.companyId));
      for (const id of [...lockIds].sort()) await this.getCompany(id, { forUpdate: true });
    }
    const oldCompanyName = String((bill.companySnapshot as any)?.name || "the old company");
    let newCompany: Company | null = null;
    if (companyChanges) {
      newCompany = (await this.getCompany(String(input.companyId))) || null;
      if (!newCompany) throw new Error("That company was not found. Choose it again.");
      if (newCompany.isActive === false) throw new Error(`${newCompany.name} is switched off. Choose another company.`);
      await this.noEwayBillYet(billId, "the company");
    }
    const taxType = (newCompany ? newCompany.gstType : bill.taxType) as any;
    // State of the place of supply: same state as the company = CGST + SGST, another state = IGST
    const placeSent = typeof input?.supplyState === "string" && input.supplyState.trim() !== "";
    if (placeSent && input.supplyState === "__other_state__") throw new Error("You chose Other state (IGST). Choose the customer's state.");
    const newPlace = placeSent ? String(input.supplyState).trim().slice(0, 60) : bill.supplyState || null;
    const homeState = String((newCompany ? newCompany.state : (bill.companySnapshot as any)?.state) || "Tamil Nadu");
    const wasInterState = Number(bill.igstRate || 0) > 0 || Number(bill.igstAmount || 0) > 0;
    const isInterState = newCompany || placeSent ? isInterStateSupply(homeState, newPlace) : wasInterState;

    // Totals from the lines, the same way as a new bill
    const oldRentPerDay = round2(
      prevLines.filter((l) => l?.entryType !== "note").reduce((x, l) => x + Math.max(0, Number(l.quantity) || 0) * Math.max(0, Number(l.unitPrice) || 0), 0)
    );
    const newRentPerDay = round2(productLines.reduce((x, l) => x + Number(l.quantity) * Number(l.unitPrice), 0));
    const subtotal = round2(productLines.reduce((x, l) => x + Number(l.amount || 0), 0));
    if (discount > round2(subtotal + transport + loading + labor + other) + 0.005) {
      throw new Error(`The discount ${formatINR(discount)} is more than the items and charges together. Check the discount.`);
    }
    const financials = calculateDocumentFinancials({
      taxType,
      itemsSubtotal: subtotal,
      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      discountAmount: discount,
      isInterState,
    });

    // What changed, in plain words, for the bill's history
    const changes: string[] = [];
    const nameOf = (l: any) => `${l.itemName}${l.sizeSpec ? ` (${l.sizeSpec})` : ""}`;
    const short = (v: unknown) => {
      const t = textOf(v).replace(/\s+/g, " ");
      return t.length > 80 ? `${t.slice(0, 79)}…` : t;
    };
    if (billDate !== billDateBefore) changes.push(`bill date ${plainDate(billDateBefore)} → ${plainDate(billDate)}`);
    if (dates.from !== datesBefore.from) changes.push(`date ${plainDate(datesBefore.from)} → ${plainDate(dates.from)}`);
    if (dates.to !== datesBefore.to) changes.push(`return by ${plainDate(datesBefore.to)} → ${plainDate(dates.to)}`);
    if (dates.days !== datesBefore.days) changes.push(`days ${datesBefore.days} → ${dates.days}`);
    if (placeChanged) changes.push(`hall or place ${short(eventBefore.place) || "not set"} → ${short(event.place) || "not set"}`);
    if (event.eventName !== eventBefore.eventName) changes.push(`function ${short(eventBefore.eventName) || "not set"} → ${short(event.eventName) || "not set"}`);
    if (event.deliveryDate !== eventBefore.deliveryDate || event.deliveryTime !== eventBefore.deliveryTime) {
      const when = (d: string, t: string) => [d ? plainDate(d) : "", t].filter(Boolean).join(" ") || "not set";
      changes.push(`delivery ${when(eventBefore.deliveryDate, eventBefore.deliveryTime)} → ${when(event.deliveryDate, event.deliveryTime)}`);
    }
    if (dates.extraDays !== datesBefore.extraDays) changes.push(`extra days ${datesBefore.extraDays} → ${dates.extraDays}`);
    for (const l of prevLines) {
      if (!l?.id) continue;
      const now = nextById.get(String(l.id));
      if (l.entryType === "note") {
        if (!now) changes.push(`note line removed: "${short(l.text || l.itemName)}"`);
        else if (textOf(now.text) !== textOf(l.text || l.itemName)) changes.push(`note line "${short(l.text || l.itemName)}" → "${short(now.text)}"`);
        continue;
      }
      const label = nameOf(l);
      if (!now) {
        changes.push(`removed ${label} × ${l.quantity}`);
        continue;
      }
      if (String(now.productId || "") !== String(l.productId || "")) {
        changes.push(`${label} × ${l.quantity} changed to ${nameOf(now)} × ${now.quantity} at ${formatINR(now.unitPrice)}`);
        continue;
      }
      if (textOf(now.sizeSpec) !== textOf(l.sizeSpec)) changes.push(`${l.itemName} size ${short(l.sizeSpec) || "not set"} → ${short(now.sizeSpec) || "not set"}`);
      const wentWithHall = placeChanged && textOf(l.deliveryLocation) === eventBefore.place && textOf(now.deliveryLocation) === event.place;
      if (textOf(now.deliveryLocation) !== textOf(l.deliveryLocation) && !wentWithHall) {
        changes.push(`${l.itemName} placed at ${short(l.deliveryLocation) || "not set"} → ${short(now.deliveryLocation) || "not set"}`);
      }
      if (textOf(now.notes) !== textOf(l.notes)) {
        changes.push(
          !textOf(now.notes) ? `${l.itemName} note removed` : !textOf(l.notes) ? `${l.itemName} note added: "${short(now.notes)}"` : `${l.itemName} note "${short(l.notes)}" → "${short(now.notes)}"`
        );
      }
      if (Number(now.quantity) !== Number(l.quantity)) changes.push(`${label} ${l.quantity} → ${now.quantity}`);
      if (Number(now.unitPrice) !== Number(l.unitPrice)) changes.push(`${label} rate ${formatINR(Number(l.unitPrice))} → ${formatINR(Number(now.unitPrice))}`);
      const daysBefore = Math.max(1, Number(l.days || billDaysBefore));
      if (Number(now.days) !== daysBefore) changes.push(`${label} days ${daysBefore} → ${now.days}`);
    }
    for (const l of nextLines) {
      if (prevById.has(String(l.id)) || prevNotes.has(String(l.id))) continue;
      changes.push(l.entryType === "note" ? `note line added: "${short(l.text)}"` : `added ${nameOf(l)} × ${l.quantity} at ${formatINR(l.unitPrice)}`);
    }
    const stayedBefore = prevLines.map((l) => String(l?.id || "")).filter((id) => id && nextById.has(id));
    const prevIds = new Set(stayedBefore);
    const stayedNow = nextLines.map((l) => String(l.id)).filter((id) => prevIds.has(id));
    if (stayedBefore.join("|") !== stayedNow.join("|")) changes.push("order of the lines changed");
    const moneyChange = (label: string, from: number, to: number) => {
      if (Math.abs(from - to) > 0.004) changes.push(`${label} ${formatINR(from)} → ${formatINR(to)}`);
    };
    moneyChange("To and Fro Transport Charges", oldCharges.transport, transport);
    moneyChange("Loading and Unloading Charges", oldCharges.loading, loading);
    moneyChange("Labour", oldCharges.labor, labor);
    if (Math.abs(oldCharges.other - other) > 0.004) changes.push(`Other charges ${formatINR(oldCharges.other)} → ${formatINR(other)}`);
    else if (oldCharges.names !== extraCharges.map((c) => `${c.label} ${c.amount}`).join("|")) changes.push("other charge names changed");
    moneyChange("Discount", oldCharges.discount, discount);
    if (placeSent && (newPlace !== (bill.supplyState || null) || isInterState !== wasInterState)) {
      changes.push(`state for GST ${bill.supplyState || "not set"} → ${newPlace} (${isInterState ? "IGST" : "CGST + SGST"})`);
    }
    // A bill number typed by hand (a bill that goes to another company gets that company's next number)
    const handNumber =
      !newCompany && input.billNumber !== undefined && input.billNumber.trim() !== bill.billNumber ? await this.numberTypedByHand("bills", billId, input.billNumber) : null;
    // Notes at the bottom of the page
    const footNotes = input.footNotes !== undefined && input.footNotes !== footNotesOf(bill) ? cleanFootText(input.footNotes, "notes") : undefined;
    if (footNotes !== undefined) changes.push(footNotes ? `notes at the bottom: "${footNotes.replace(/\n/g, " / ").slice(0, 120)}"` : "notes at the bottom removed");
    const footTerms = input.footTerms !== undefined && input.footTerms !== footTermsOf(bill, "bill") ? cleanFootText(input.footTerms, "terms") : undefined;
    if (footTerms !== undefined) changes.push(footTerms ? `terms and conditions: "${footTerms.replace(/\n/g, " / ").slice(0, 120)}"` : "terms and conditions removed");
    if (handNumber) await this.noEwayBillYet(billId, "the bill number");
    if (handNumber) changes.unshift(`bill number ${bill.billNumber} → ${handNumber}`);
    // Nothing is different (also the second of two identical saves): nothing is written, no stock moves
    if (changes.length === 0 && !newCompany && takeOff.length === 0) return bill;

    const before = { grandTotal: bill.grandTotal, billNumber: bill.billNumber };
    let newNumber: string | null = null;
    if (newCompany) {
      newNumber = await this.getNextDocumentNumber(newCompany.id, "INVOICE", billDate || undefined);
      changes.unshift(`billed by ${oldCompanyName} → ${newCompany.name}, bill number ${before.billNumber} → ${newNumber}`);
      bill.taxType = taxType;
    }

    // Sent pieces that left the bill come off the delivery challans and go back to stock
    const passesLeft = takeOff.length > 0 ? await this.takeSentPiecesOff(bill, gatePasses, takeOff, changes) : gatePasses;
    if (takeOff.length > 0) {
      const left = sentCountsByProduct(passesLeft);
      const recorded = new Map<string, ReturnCounts>();
      let good = 0;
      let damaged = 0;
      let missing = 0;
      for (const gp of passesLeft) {
        for (const it of gp.items || []) {
          good += Number(it.quantityReturned || 0);
          damaged += Number(it.quantityDamaged || 0);
          missing += Number(it.quantityMissing || 0);
          if (!it.productId) continue;
          const cur = recorded.get(it.productId) || { good: 0, damaged: 0, missing: 0 };
          cur.good += Number(it.quantityReturned || 0);
          cur.damaged += Number(it.quantityDamaged || 0);
          cur.missing += Number(it.quantityMissing || 0);
          recorded.set(it.productId, cur);
        }
      }
      nextLines = applyRecordedReturnsToLines(nextLines, left.size > 0 ? recorded : new Map(), bill.incidents);
      bill.totalReturnedGood = good;
      bill.totalDamaged = damaged;
      bill.totalMissing = missing;
      // Nothing is out or back any more: the bill is as if it was never sent
      if (passesLeft.length === 0) bill.actualReturnDate = null;
    }

    // The item rows need proper ids, so a note from the bill page gets its own now
    nextLines = nextLines.map((l) => (l.entryType === "note" && l.id ? { ...l, id: properId(String(l.id)) } : l));
    bill.documentLines = nextLines;
    bill.transportCharges = transport;
    bill.loadingCharges = loading;
    bill.laborCharges = labor;
    bill.otherCharges = other;
    bill.extraCharges = extraCharges;
    bill.discountAmount = discount;
    bill.subtotal = financials.subtotal;
    bill.taxableAmount = financials.taxableAmount;
    bill.cgstRate = financials.cgstRate;
    bill.cgstAmount = financials.cgstAmount;
    bill.sgstRate = financials.sgstRate;
    bill.sgstAmount = financials.sgstAmount;
    bill.igstRate = financials.igstRate;
    bill.igstAmount = financials.igstAmount;
    bill.totalTax = financials.totalTax;
    bill.originalGrandTotal = financials.grandTotal;
    // Extra days rent added with Change bill follows the new rent per day and the extra days that are left
    bill.additionalRentalCharges = extraDaysRentAfterEdit({
      charge: Number(bill.additionalRentalCharges || 0),
      extraDaysBefore: datesBefore.extraDays,
      extraDaysAfter: dates.extraDays,
      rentPerDayBefore: oldRentPerDay,
      rentPerDayAfter: newRentPerDay,
    });
    const payments = await this.getPayments(billId);
    this.recalculateBillFinancials(bill, payments);
    // A new total below what was paid is allowed: the bill then shows the extra to give back (Payments → Give money back)

    // The bill reads its extra days from the latest change that has them
    const amendments = [...(bill.amendments || [])];
    if (dates.extraDays !== datesBefore.extraDays) {
      amendments.push({
        id: crypto.randomUUID(),
        billId,
        amendmentNumber: amendments.length + 1,
        reason: "Dates changed in Edit bill",
        changes: {
          expectedReturnDate: dates.to,
          previousToDate: datesBefore.to || null,
          additionalRentalDays: dates.extraDays,
          additionalRentalCharges: bill.additionalRentalCharges,
        },
        createdAt: new Date().toISOString(),
        authorizedBy: actor.name,
      } as BillAmendment);
    }
    // "Date of Supply" on the printed bill is the from-date unless it was set to something else
    const supplyFollows = !bill.supplyDate || String(bill.supplyDate).slice(0, 10) === datesBefore.from;

    await this.updateBill(billId, {
      documentLines: nextLines,
      transportCharges: transport,
      loadingCharges: loading,
      laborCharges: labor,
      otherCharges: other,
      extraCharges,
      discountAmount: discount,
      subtotal: bill.subtotal,
      taxableAmount: bill.taxableAmount,
      cgstRate: bill.cgstRate,
      cgstAmount: bill.cgstAmount,
      sgstRate: bill.sgstRate,
      sgstAmount: bill.sgstAmount,
      igstRate: bill.igstRate,
      igstAmount: bill.igstAmount,
      totalTax: bill.totalTax,
      originalGrandTotal: bill.originalGrandTotal,
      grandTotal: bill.grandTotal,
      additionalRentalCharges: bill.additionalRentalCharges,
      balanceDue: bill.balanceDue,
      amountInWords: bill.amountInWords,
      paymentStatus: bill.paymentStatus,
      customerCredit: bill.customerCredit,
      amountPaid: bill.amountPaid,
      advancePaid: bill.advancePaid,
      ...(billDate !== billDateBefore ? { billDate } : {}),
      ...(dates.changed
        ? {
            rentalStartDate: dates.from,
            rentalEndDate: dates.to,
            expectedReturnDate: dates.to,
            rentalDays: dates.days,
            rentalDuration: dates.days,
            amendments,
            ...(supplyFollows ? { supplyDate: dates.from } : {}),
          }
        : {}),
      ...(takeOff.length > 0
        ? {
            totalReturnedGood: bill.totalReturnedGood,
            totalDamaged: bill.totalDamaged,
            totalMissing: bill.totalMissing,
            actualReturnDate: bill.actualReturnDate ?? null,
          }
        : {}),
      ...(placeSent ? { supplyState: newPlace } : {}),
      ...(placeChanged
        ? {
            placeOfSupply: event.place,
            ...(!textOf(bill.deliveryLocation) || textOf(bill.deliveryLocation) === eventBefore.place ? { deliveryLocation: event.place || null } : {}),
          }
        : {}),
      ...(event.eventName !== eventBefore.eventName ? { eventName: event.eventName || null } : {}),
      ...(event.deliveryDate !== eventBefore.deliveryDate ? { deliveryDate: event.deliveryDate || null } : {}),
      ...(event.deliveryTime !== eventBefore.deliveryTime ? { deliveryTime: event.deliveryTime || null } : {}),
      // Changed after it was sent: the bill page asks staff to send the new bill again
      ...(bill.sentAt ? { changedAfterSentAt: new Date().toISOString() } : {}),
      ...(newCompany && newNumber
        ? { companyId: newCompany.id, companySnapshot: newCompany, taxType: newCompany.gstType as any, billNumber: newNumber }
        : {}),
      ...(handNumber ? { billNumber: handNumber } : {}),
      ...(footNotes !== undefined ? { footNotes } : {}),
      ...(footTerms !== undefined ? { footTerms } : {}),
    }, actor);
    if (handNumber) {
      const { error: qErr } = await this.supabase.from("quotations").update({ converted_bill_number: handNumber }).eq("converted_bill_id", billId);
      if (qErr) throw new Error(friendlyDbError("updating the quotation", qErr));
      bill.billNumber = handNumber;
    }

    // Records that belong to the bill follow its new company (and its new number)
    if (newCompany && newNumber) {
      // Every company has its own customers: the bill goes to that company's record of the same customer
      const customerId = bill.customerId
        ? await this.ensureCustomerId({
            customerId: bill.customerId,
            customerName: bill.customerName,
            customerPhone: bill.customerPhone,
            customerAddress: bill.customerAddress,
            customerGstin: bill.customerGstin,
            companyId: newCompany.id,
          })
        : null;
      if (customerId && customerId !== bill.customerId) {
        const { error: custErr } = await this.supabase.from("bills").update({ customer_id: customerId }).eq("id", billId);
        if (custErr) throw new Error(friendlyDbError("moving the customer to the new company", custErr));
        bill.customerId = customerId;
      }
      const moveTo = { company_id: newCompany.id, ...(customerId ? { customer_id: customerId } : {}) };
      const { error: payErr } = await this.supabase.from("payments").update(moveTo).eq("bill_id", billId);
      if (payErr) throw new Error(friendlyDbError("moving the payments to the new company", payErr));
      if (gpIds.length > 0) {
        const { error: gpErr } = await this.supabase
          .from("gate_passes")
          .update({ ...moveTo, company_snapshot: newCompany })
          .eq("bill_id", billId);
        if (gpErr) throw new Error(friendlyDbError("moving the delivery challans to the new company", gpErr));
        const { error: retErr } = await this.supabase.from("returns").update(moveTo).in("gate_pass_id", gpIds);
        if (retErr) throw new Error(friendlyDbError("moving the returns to the new company", retErr));
      }
      const { error: qErr } = await this.supabase
        .from("quotations")
        .update({ converted_bill_number: newNumber })
        .eq("converted_bill_id", billId);
      if (qErr) throw new Error(friendlyDbError("updating the quotation", qErr));
      bill.billNumber = newNumber;
    }

    // The delivery challans carry the return date too (printed for the staff collecting the goods)
    if (dates.changed && dates.to !== datesBefore.to && passesLeft.length > 0) {
      const { error } = await this.supabase.from("gate_passes").update({ expected_return_date: dates.to }).eq("bill_id", billId);
      if (error) throw new Error(friendlyDbError("updating the return date on the delivery challan", error));
    }
    await this.putNewSizesOnGatePasses(passesLeft, prevLines, productLines);
    await this.saveBillItemRows(billId, nextLines);

    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: bill.customerName,
      action: "BILL_ITEMS_CHANGED",
      actionLabel: wasFinished ? "Finished bill edited" : "Bill edited",
      actor,
      details: {
        summary: `Bill #${before.billNumber} edited: ${changes.join("; ")}. Total ${formatINR(before.grandTotal)} → ${formatINR(bill.grandTotal)}`,
        changes,
        newValues: { grandTotal: bill.grandTotal, balanceDue: bill.balanceDue },
      },
    });

    // A finished bill that now has money to collect, or money to give back, is opened again so that can be done
    if (wasFinished && (Number(bill.balanceDue || 0) > 0.005 || Number(bill.customerCredit || 0) > 0.005)) {
      await this.updateBill(billId, { status: "ISSUED" }, actor);
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_REOPENED",
        actionLabel: "Bill opened again",
        actor,
        details: {
          summary:
            Number(bill.balanceDue || 0) > 0.005
              ? `Bill #${bill.billNumber} opened again after editing: ${formatINR(bill.balanceDue)} is now to pay`
              : `Bill #${bill.billNumber} opened again after editing: ${formatINR(Number(bill.customerCredit || 0))} to give back to the customer`,
          reason: Number(bill.balanceDue || 0) > 0.005 ? "Edited after finishing; new balance to collect" : "Edited after finishing; money to give back",
        },
      });
    }

    // Read back, so the status (Booked / Goods out / All back) is the one after the change
    const saved = await this.getBill(billId);
    if (!saved) throw new Error("Bill not found.");
    return saved;
  }

  /**
   * Takes pieces off the bill's delivery challans because they were taken off the bill (Edit bill). Pieces still out go back to
   * stock (on rent −, in godown +, with a stock history row); pieces that already came back only leave the papers, stock has
   * them. Newest delivery challan first. A delivery challan line with nothing left is removed, and so is a delivery challan with no lines left.
   * Adds what was done to `changes` and returns the delivery challans as they are afterwards.
   */
  private async takeSentPiecesOff(
    bill: Bill,
    gatePasses: GatePass[],
    takeOff: { productId: string; toStock: number; alreadyBack: number }[],
    changes: string[]
  ): Promise<GatePass[]> {
    const passes = gatePasses.map((gp) => ({ ...gp, items: (gp.items || []).map((it) => ({ ...it })) }));
    const touched = new Set<string>();

    // Items in a fixed order, so two saves at the same moment never wait for each other's stock rows
    for (const t of [...takeOff].sort((a, b) => a.productId.localeCompare(b.productId))) {
      let toStock = t.toStock;
      let alreadyBack = t.alreadyBack;
      const lines = passes.flatMap((gp) => gp.items.filter((it) => it.productId === t.productId).map((it) => ({ gp, it })));
      const offPass = new Map<string, { stock: number; back: number }>();
      const note = (gp: GatePass, stock: number, back: number) => {
        const cur = offPass.get(gp.id) || { stock: 0, back: 0 };
        offPass.set(gp.id, { stock: cur.stock + stock, back: cur.back + back });
        touched.add(gp.id);
      };
      const stillOut = (it: GatePassItem) =>
        Math.max(0, Number(it.quantityDispatched || 0) - Number(it.quantityReturned || 0) - Number(it.quantityDamaged || 0) - Number(it.quantityMissing || 0));
      for (const { gp, it } of lines) {
        const n = Math.min(toStock, stillOut(it));
        if (n <= 0) continue;
        it.quantityDispatched -= n;
        toStock -= n;
        note(gp, n, 0);
      }
      for (const { gp, it } of lines) {
        const n = Math.min(alreadyBack, Number(it.quantityReturned || 0));
        if (n <= 0) continue;
        it.quantityDispatched -= n;
        it.quantityReturned = Number(it.quantityReturned || 0) - n;
        alreadyBack -= n;
        note(gp, 0, n);
        await this.takeOffReturnRows(gp.id, it, n);
      }
      for (const { it } of lines) {
        const { error } =
          Number(it.quantityDispatched) > 0
            ? await this.supabase
                .from("gate_pass_items")
                .update({ quantity_dispatched: it.quantityDispatched, quantity_returned: Number(it.quantityReturned || 0) })
                .eq("id", it.id)
            : await this.supabase.from("gate_pass_items").delete().eq("id", it.id);
        if (error) throw new Error(friendlyDbError("changing the delivery challan", error));
      }

      const name = lines[0]?.it.itemName || "this item";
      const back = t.toStock - toStock;
      if (back > 0) {
        const prod = await this.getProduct(t.productId, { forUpdate: Boolean(this.executorOverride) });
        if (!prod) throw new Error(`${name} is no longer in the item list, so its stock cannot be changed. Ask the owner to check the item list.`);
        const available = (prod.availableQuantity || 0) + back;
        const rented = Math.max(0, (prod.rentedQuantity || 0) - back);
        // Owned always covers what is counted, the same rule as when goods come back
        const counted =
          available + rented + (prod.damagedQuantity || 0) + (prod.missingQuantity || 0) + (prod.reservedQuantity || 0) + (prod.maintenanceQuantity || 0);
        const owned = Math.max(prod.totalOwnedQuantity || 0, counted);
        await this.updateProduct(t.productId, {
          availableQuantity: available,
          rentedQuantity: rented,
          ...(owned !== (prod.totalOwnedQuantity || 0) ? { totalOwnedQuantity: owned } : {}),
        });
        const { error } = await this.supabase.from("inventory_movements").insert({
          product_id: t.productId,
          movement_type: "RETURN_GOOD",
          quantity_change: back,
          reference_type: "BILL",
          reference_id: bill.id,
          balance_after: available,
          notes: `Taken off bill ${bill.billNumber}: ${back} back in stock`,
        });
        if (error) throw new Error(friendlyDbError("inserting inventory movement", error));
      }
      for (const gp of passes) {
        const n = offPass.get(gp.id);
        if (n?.stock) changes.push(`${n.stock} ${name} taken off delivery challan ${gp.gatePassNumber} and put back in stock`);
        if (n?.back) changes.push(`${n.back} ${name} taken off delivery challan ${gp.gatePassNumber} (already back in the godown)`);
      }
    }

    const left: GatePass[] = [];
    for (const gp of passes) {
      gp.items = gp.items.filter((it) => Number(it.quantityDispatched) > 0);
      if (!touched.has(gp.id)) {
        left.push(gp);
        continue;
      }
      if (gp.items.length === 0) {
        const { error } = await this.supabase.from("gate_passes").delete().eq("id", gp.id);
        if (error) throw new Error(friendlyDbError("removing the empty delivery challan", error));
        const who = [gp.vehicleNumber, gp.driverName].filter(Boolean).join(", ");
        changes.push(`delivery challan ${gp.gatePassNumber}${who ? ` (${who})` : ""} removed, nothing is left on it`);
        continue;
      }
      const accounted = (it: GatePassItem) => Number(it.quantityReturned || 0) + Number(it.quantityDamaged || 0) + Number(it.quantityMissing || 0);
      const status = gp.items.every((it) => accounted(it) >= Number(it.quantityDispatched || 0))
        ? "RETURNED"
        : gp.items.some((it) => accounted(it) > 0)
        ? "PARTIALLY_RETURNED"
        : "DISPATCHED";
      const { error } = await this.supabase.from("gate_passes").update({ status }).eq("id", gp.id);
      if (error) throw new Error(friendlyDbError("changing the delivery challan", error));
      left.push({ ...gp, status: status as GatePass["status"] });
    }
    return left;
  }

  /** The "goods coming back" rows of one delivery challan line lose the same pieces, latest first, so both papers still agree. */
  private async takeOffReturnRows(gatePassId: string, item: GatePassItem, pieces: number): Promise<void> {
    const { data: returns, error } = await this.supabase.from("returns").select("id, created_at").eq("gate_pass_id", gatePassId);
    if (error) throw new Error(friendlyDbError("reading the returned goods", error));
    const order = new Map<string, number>((returns || []).map((r: any) => [String(r.id), Date.parse(r.created_at) || 0]));
    if (order.size === 0) return;
    const { data: rows, error: rowsErr } = await this.supabase
      .from("return_items")
      .select("id, return_id, product_id, gate_pass_item_id, quantity_returned_good")
      .in("return_id", [...order.keys()]);
    if (rowsErr) throw new Error(friendlyDbError("reading the returned goods", rowsErr));
    const mine = (rows || [])
      .filter((r: any) => (r.gate_pass_item_id ? r.gate_pass_item_id === item.id : r.product_id === item.productId))
      .sort((a: any, b: any) => (order.get(String(b.return_id)) || 0) - (order.get(String(a.return_id)) || 0));
    let left = pieces;
    for (const r of mine) {
      const n = Math.min(left, Number(r.quantity_returned_good || 0));
      if (n <= 0) continue;
      left -= n;
      const { error: updErr } = await this.supabase
        .from("return_items")
        .update({ quantity_returned_good: Number(r.quantity_returned_good) - n })
        .eq("id", r.id);
      if (updErr) throw new Error(friendlyDbError("changing the returned goods", updErr));
    }
  }

  /** A size corrected on the bill shows on its delivery challans too, when no line of that item still has the old size. */
  private async putNewSizesOnGatePasses(gatePasses: GatePass[], before: any[], after: any[]): Promise<void> {
    const nextById = new Map(after.map((l) => [String(l.id), l]));
    for (const l of before) {
      const now = l?.id && l.entryType !== "note" ? nextById.get(String(l.id)) : undefined;
      if (!now || !l.productId || now.productId !== l.productId || sameSize(now.sizeSpec, l.sizeSpec)) continue;
      if (after.some((x) => x.productId === l.productId && sameSize(x.sizeSpec, l.sizeSpec))) continue;
      for (const it of gatePasses.flatMap((gp) => gp.items || [])) {
        if (it.productId !== l.productId || !sameSize(it.sizeSpec, l.sizeSpec)) continue;
        const { error } = await this.supabase.from("gate_pass_items").update({ size_spec: now.sizeSpec || null }).eq("id", it.id);
        if (error) throw new Error(friendlyDbError("changing the size on the delivery challan", error));
      }
    }
  }

  /** Makes the bill's item rows the same as its lines: rows of removed lines go, the others are updated or added. */
  private async saveBillItemRows(billId: string, lines: any[]): Promise<void> {
    const { data: rows, error } = await this.supabase.from("bill_items").select("*").eq("bill_id", billId);
    if (error) throw new Error(friendlyDbError("reading the bill's items", error));
    const have = new Map<string, any>((rows || []).map((r: any) => [String(r.id), r]));
    const wanted = new Set(lines.map((l) => String(l.id)));
    const gone = [...have.values()].filter((r) => !wanted.has(String(r.id)));
    if (gone.length > 0) {
      const { error: delErr } = await this.supabase.from("bill_items").delete().in("id", gone.map((r) => r.id));
      if (delErr) throw new Error(friendlyDbError("removing items from the bill", delErr));
    }
    const toAdd: Record<string, any>[] = [];
    for (const l of lines) {
      const isNote = l.entryType === "note";
      const values: Record<string, any> = {
        entry_type: isNote ? "note" : "product",
        position: Number(l.position || 0),
        item_order: Number(l.itemOrder ?? l.position ?? 0),
        text: isNote ? l.text || l.itemName || "" : null,
        product_id: isNote ? null : l.productId || null,
        item_name: String((isNote ? l.text || l.itemName || "Note" : l.itemName) || "Item").slice(0, 255),
        size_spec: isNote ? null : l.sizeSpec || null,
        quantity: isNote ? 0 : l.quantity,
        days: isNote ? 0 : l.days,
        unit_price: isNote ? 0 : l.unitPrice,
        amount: isNote ? 0 : l.amount,
        notes: isNote ? null : l.notes || null,
      };
      const row = have.get(String(l.id));
      if (!row) {
        // A swapped or old line keeps the branch its item was under
        toAdd.push({ id: l.id, bill_id: billId, bill_branch_id: gone.find((r) => r.product_id && r.product_id === l.productId)?.bill_branch_id || null, quantity_physically_returned: 0, created_at: new Date().toISOString(), ...values });
        continue;
      }
      if (Object.keys(values).every((k) => String(values[k] ?? "") === String(row[k] ?? "") || (values[k] !== null && row[k] !== null && Number(values[k]) === Number(row[k])))) continue;
      const { error: updErr } = await this.supabase.from("bill_items").update(values).eq("id", l.id);
      if (updErr) throw new Error(friendlyDbError("changing items on the bill", updErr));
    }
    if (toAdd.length > 0) {
      const { data: branches } = await this.supabase.from("bill_branches").select("id").eq("bill_id", billId).order("section_order", { ascending: true });
      const firstBranch = (branches || [])[0]?.id || null;
      const { error: insErr } = await this.supabase.from("bill_items").insert(toAdd.map((r) => ({ ...r, bill_branch_id: r.bill_branch_id || firstBranch })));
      if (insErr) throw new Error(friendlyDbError("adding items to the bill", insErr));
    }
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
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CLOSED") {
      throw new Error("This bill is finished, so returned goods cannot be added to it. The owner or admin can open it again first.");
    }
    if (bill.status === "CANCELLED") {
      throw new Error("This bill is cancelled, so no goods can come back on it.");
    }

    // 2. Lock company row in deterministic order (Bill -> Company -> GatePass -> Products)
    // to prevent deadlocks with concurrent operations (such as dispatches) that lock Company before Products.
    if (bill.companyId) {
      await this.getCompany(bill.companyId, { forUpdate: Boolean(this.executorOverride) });
    }

    // 2. Validate input items
    if (!data.items || !Array.isArray(data.items) || data.items.length === 0) {
      throw new Error("Type how many pieces came back first.");
    }

    // 3. Locate existing delivery challan(es) for this bill
    let allBillGpsQuery = this.supabase
      .from("gate_passes")
      .select("*")
      .eq("bill_id", billId)
      .order("created_at", { ascending: false });
    if (this.executorOverride) {
      allBillGpsQuery = (allBillGpsQuery as any).forUpdate();
    }
    const { data: gps, error: gpErr } = await allBillGpsQuery;
    if (gpErr) throw new Error(friendlyDbError("fetching delivery challans", gpErr));

    let allBillGps = gps || [];
    if (allBillGps.length === 0) {
      if (this.executorOverride) {
        throw new Error(`No goods have been sent on bill ${bill.billNumber} yet, so nothing can come back. Press Send goods first.`);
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
        throw new Error(`That delivery challan is not on bill ${bill.billNumber}. Open the bill again and retry.`);
      }
    }

    // 4. Lock delivery challan items across all delivery challans for this bill
    const allBillGpIds = allBillGps.map((gp: any) => gp.id);
    let gpItemsQuery = this.supabase
      .from("gate_pass_items")
      .select("*")
      .in("gate_pass_id", allBillGpIds);
    if (this.executorOverride) {
      gpItemsQuery = (gpItemsQuery as any).forUpdate();
    }
    const { data: fetchedGpItems, error: gpItemsErr } = await gpItemsQuery;
    if (gpItemsErr) throw new Error(friendlyDbError("fetching delivery challan items", gpItemsErr));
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

      const label = it.itemName || "an item";
      // Pieces are counted in whole numbers, never below 0
      if (![good, damaged, missing].every((n) => Number.isFinite(n) && Number.isInteger(n) && n >= 0)) {
        throw new Error(`"${label}": type whole numbers of pieces (0, 1, 2 …), not parts of a piece.`);
      }

      const totalReturning = good + damaged + missing;
      if (totalReturning <= 0) {
        throw new Error(`"${label}": type how many came back.`);
      }

      // Match against candidate gate-pass items
      let matchingGp: any = null;
      if (it.gatePassItemId) {
        matchingGp = candidateGpItems.find((gpi: any) => gpi.id === it.gatePassItemId);
        if (!matchingGp) {
          throw new Error(`"${label}" was not sent on this bill. Open the bill again and retry.`);
        }
      } else if (it.id && candidateGpItems.some((gpi: any) => gpi.id === it.id)) {
        matchingGp = candidateGpItems.find((gpi: any) => gpi.id === it.id);
      } else if (it.productId) {
        let matches = candidateGpItems.filter((gpi: any) => gpi.product_id === it.productId);
        if (matches.length === 0) {
          throw new Error(`"${label}" was not sent on this bill, so it cannot come back on it.`);
        }
        // Sent on two trips: a trip whose pieces are all back cannot take more, so only the open one counts
        const open = matches.filter(
          (gpi: any) =>
            Number(gpi.quantity_dispatched || 0) -
              Number(gpi.quantity_returned || 0) -
              Number(gpi.quantity_damaged || 0) -
              Number(gpi.quantity_missing || 0) >
            0
        );
        if (matches.length > 1 && open.length === 1) matches = open;
        if (matches.length > 1) {
          throw new Error(`"${label}" went out on more than one trip. Record it in "Goods coming back" on the bill page, one row per trip.`);
        }
        matchingGp = matches[0];
      } else {
        throw new Error(`"${label}" was not sent on this bill, so it cannot come back on it.`);
      }

      resolvedLines.push({
        // The item is the one that went out on that delivery challan line, whatever the request says
        it: { ...it, productId: matchingGp.product_id || null, itemName: it.itemName || matchingGp.item_name },
        matchingGpItem: matchingGp,
        good,
        damaged,
        missing,
        totalReturning,
      });
    }

    if (resolvedLines.length === 0) {
      throw new Error("Type how many pieces came back first.");
    }

    // Verify all return lines belong to a single delivery challan (a Return header represents one delivery challan receipt)
    const referencedGpIds = Array.from(new Set(resolvedLines.map((rl) => rl.matchingGpItem.gate_pass_id)));
    if (referencedGpIds.length > 1) {
      throw new Error("These goods went out on different trips. Save each trip's goods separately (the Goods coming back table does this for you).");
    }
    const gatePassId = referencedGpIds[0];
    const gatePass = allBillGps.find((gp: any) => gp.id === gatePassId);

    // Return date: a real date, not before the goods went out on that trip and not after today (India time)
    const todayIndia = indiaToday();
    const returnDate = String(data.returnDate || todayIndia).trim().slice(0, 10);
    {
      const ms = Date.parse(`${returnDate}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== returnDate) {
        throw new Error("Type a correct date for when the goods came back.");
      }
      if (returnDate > todayIndia) {
        throw new Error("The date goods came back cannot be after today.");
      }
      const sentAt = gatePass?.dispatch_date || gatePass?.created_at;
      const sentOn = sentAt ? indiaToday(new Date(sentAt)) : "";
      if (sentOn && returnDate < sentOn) {
        throw new Error(`The date goods came back cannot be before they were sent (${sentOn}).`);
      }
    }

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
          outstanding > 0
            ? `"${matchingGpItem.item_name}": only ${outstanding} still out, but ${totalReturning} were typed. Check the numbers.`
            : `"${matchingGpItem.item_name}": all pieces sent are already back.`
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
        throw new Error("One of these items is no longer in the item list, so its stock cannot be updated. Ask the owner to check the item list.");
      }
      productMap.set(pId, prod);
    }

    // 8. Generate Return Header Details
    const returnNumber = data.returnNumber || (await this.nextDailyNumber("returns", "return_number", "RET"));
    const retId = (data.id && typeof data.id === "string" && data.id.trim()) ? data.id.trim() : toValidUuid(data.id);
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
      if (gpiUpdateErr) throw new Error(friendlyDbError("updating delivery challan item", gpiUpdateErr));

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

    // 9. Update Delivery Challan Status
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
    if (gpUpdateErr) throw new Error(friendlyDbError("updating delivery challan status", gpUpdateErr));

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

    // Derive authoritative totalDispatched from ALL delivery challan items for this bill
    const totalDispatched = allBillGpItems.reduce(
      (sum: number, gpi: any) => sum + Number(gpi.quantity_dispatched || 0),
      0
    );
    bill.totalDispatched = totalDispatched;

    // Total accounted across all delivery challans for this bill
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

  /**
   * Takes one payment (and the TDS cut from it). The bill is locked while the balance is checked, so two payments
   * at the same moment can never add up to more than the balance; all or nothing.
   */
  async recordPayment(data: any): Promise<Payment> {
    if (this.executorOverride) return this.executeRecordPayment(data);
    return this.withTransaction((txStore) => txStore.executeRecordPayment(data));
  }

  async executeRecordPayment(data: any): Promise<Payment> {
    const id = data.id || crypto.randomUUID();

    let customerId = data.customerId;
    let customerName = data.customerName;
    let companyId = data.companyId;
    const paymentType = String(data.paymentType || "RENTAL_PAYMENT").toUpperCase();
    if (!["RENTAL_PAYMENT", "ADVANCE", "SECURITY_DEPOSIT", "DEPOSIT_REFUND", "DAMAGE_SETTLEMENT", "REFUND", "TDS"].includes(paymentType)) {
      throw new Error("Choose what the money is for: Rent, Advance, Security deposit or Damage charges.");
    }
    const amount = round2(Number(data.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Type an amount more than ₹0.");
    // TDS the customer cut from this rent payment (recorded as its own TDS line, right after the payment)
    const tdsWithPayment = paymentType === "RENTAL_PAYMENT" ? round2(Number(data.tdsAmount || 0)) : 0;
    const tdsPct = Number(data.tdsPercent);
    const tdsPercentText = Number.isFinite(tdsPct) && tdsPct > 0 && tdsPct <= 100 ? `${round2(tdsPct)}% ` : "";
    if (!Number.isFinite(tdsWithPayment) || tdsWithPayment < 0) throw new Error("Type the TDS as ₹0 or more.");

    // A real date, not in the future and not before 2020 (a typing mistake otherwise)
    const today = indiaToday();
    let paymentDate = today;
    if (data.paymentDate !== undefined && data.paymentDate !== null && String(data.paymentDate).trim() !== "") {
      const d = String(data.paymentDate).trim().slice(0, 10);
      const ms = Date.parse(`${d}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== d) {
        throw new Error("Type a correct payment date.");
      }
      if (d > today) throw new Error("The payment date cannot be in the future. Check the date.");
      // Old records brought in by "Import old records" can be older (set only by the importer, never from a screen)
      if (d < "2020-01-01" && data.historicalImport !== true) throw new Error("The payment date is too old. Check the date.");
      paymentDate = d;
    }

    // Money is always taken against a bill, so it shows on that bill and in its history
    if (!data.billId) throw new Error("Open the bill and take the payment there (Payments → Take payment).");
    {
      const b = await this.getBill(data.billId, { forUpdate: Boolean(this.executorOverride) });
      if (!b) throw new Error("Bill not found.");
      if (b.status === "CANCELLED") throw new Error("This bill is cancelled, so no money can be taken on it.");
      if (b.status === "CLOSED" && paymentType !== "DEPOSIT_REFUND" && paymentType !== "REFUND") {
        throw new Error("This bill is finished, so no more money can be taken on it. Open it again first if this is needed.");
      }
      // Money given back: only what the customer paid above the bill
      if (paymentType === "REFUND") {
        const extra = round2(Number(b.customerCredit || 0));
        if (extra <= 0.005) throw new Error("The customer has not paid more than this bill, so there is nothing to give back.");
        if (amount > extra + 0.005) throw new Error(`The customer paid only ${formatINR(extra)} more than the bill. Give back that much or less.`);
      }
      if (paymentType === "DEPOSIT_REFUND") {
        const held = round2(Number(b.securityDepositHeld || 0));
        if (held <= 0) throw new Error("No security deposit is held on this bill, so there is nothing to give back.");
        if (amount > held + 0.005) throw new Error(`Only ${formatINR(held)} deposit is held on this bill. Give back that much or less.`);
      }
      // Rent, advance, damage charges and TDS can never be more than what is left to pay (a deposit is kept apart, so it has no limit)
      if (["RENTAL_PAYMENT", "ADVANCE", "DAMAGE_SETTLEMENT", "TDS"].includes(paymentType)) {
        const balance = Math.max(0, round2(Number(b.balanceDue || 0)));
        if (round2(amount + tdsWithPayment) > balance + 0.005) {
          throw new Error(
            balance <= 0
              ? `The balance is only ${formatINR(0)}. Nothing is left to pay on this bill.`
              : tdsWithPayment > 0
              ? `The balance is only ${formatINR(balance)}. The payment and the TDS together must be that much or less.`
              : `The balance is only ${formatINR(balance)}. Type that much or less.`
          );
        }
      }
      customerId = customerId || b.customerId;
      customerName = customerName || b.customerName;
      companyId = companyId || b.companyId;
    }

    // Receipt numbers: RCPT for money in, CN (credit note) for money given back, TDS for tax cut by the customer
    const numberCode = paymentType === "REFUND" ? "CN" : paymentType === "TDS" ? "TDS" : "RCPT";
    // The company before the number, in the same order as a new bill with an advance (else the two could block each other)
    if (this.executorOverride && companyId) await this.getCompany(companyId, { forUpdate: true });
    const paymentNumber = data.paymentNumber || (await this.nextDailyNumber("payments", "payment_number", numberCode));
    // TDS is not money that moved, so it has no cash or bank account
    const paymentMethod = paymentType === "TDS" ? "TDS" : data.paymentMethod && String(data.paymentMethod).toUpperCase() !== "TDS" ? data.paymentMethod : "CASH";
    const { tdsAmount: _tds, ...paymentData } = data;
    const newPayment: Payment = {
      ...paymentData,
      ...(paymentType === "TDS" ? { moneyAccountId: null } : {}),
      id,
      paymentNumber,
      companyId,
      customerId,
      customerName,
      paymentType,
      paymentMethod,
      amount,
      paymentDate,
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
        const towardsRent = !isAdvance && !["SECURITY_DEPOSIT", "DEPOSIT_REFUND", "REFUND"].includes(paymentType);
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
            action: paymentType === "REFUND" ? "MONEY_GIVEN_BACK" : paymentType === "TDS" ? "TDS_RECORDED" : "PAYMENT_RECORDED",
            actionLabel:
              paymentType === "REFUND"
                ? "Money given back"
                : paymentType === "TDS"
                ? "TDS held by customer"
                : `Payment Recorded (${newPayment.paymentType})`,
            actor: resolvedActor,
            details: {
              summary:
                paymentType === "REFUND"
                  ? `${formatINR(newPayment.amount)} given back to the customer by ${newPayment.paymentMethod} (credit note ${newPayment.paymentNumber}) by ${resolvedActor.name}`
                  : paymentType === "TDS"
                  ? `TDS of ${formatINR(newPayment.amount)} cut by the customer noted by ${resolvedActor.name}`
                  : `Payment of ₹${newPayment.amount.toFixed(2)} recorded via ${newPayment.paymentMethod} by ${resolvedActor.name} (${resolvedActor.role})`,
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

    // The TDS cut from this payment, as its own line (the balance check above already allowed both together)
    if (tdsWithPayment > 0) {
      await this.recordPayment({
        billId: data.billId,
        companyId,
        customerId,
        customerName,
        paymentType: "TDS",
        amount: tdsWithPayment,
        paymentDate,
        referenceNumber: data.referenceNumber,
        notes: `TDS ${tdsPercentText}held from payment ${paymentNumber}`,
        actor: data.actor,
      });
    }

    return mapPaymentFromRow(inserted);
  }

  /** The e-way bill at the government carries the company's GST no. and the bill number, so both stay while there is one. */
  private async noEwayBillYet(billId: string, what: string): Promise<void> {
    const { data, error } = await this.supabase.from("eway_bills").select("eway_bill_number").eq("bill_id", billId).limit(1);
    if (error) throw new Error(friendlyDbError("checking the e-way bill", error));
    const number = (data as { eway_bill_number: string }[] | null)?.[0]?.eway_bill_number;
    if (number) {
      throw new Error(
        `E-way bill ${number} was made for this bill, so ${what} cannot be changed yet. First cancel it on the government e-way bill website. Then delete it here in Bills > E-way bills, and change ${what} again.`
      );
    }
  }

  /**
   * A bill or quotation number typed by hand: checked, and free to use. A cancelled bill or quotation gives its number up
   * (it keeps the number with "(cancelled)" behind it).
   */
  private async numberTypedByHand(table: "bills" | "quotations", id: string, typed: string): Promise<string> {
    const word = table === "bills" ? "bill" : "quotation";
    const column = table === "bills" ? "bill_number" : "quotation_number";
    const number = String(typed ?? "").replace(/\s+/g, " ").trim();
    if (!number) throw new Error(`Type the ${word} number.`);
    if (!/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}$/.test(number)) throw new Error(`Type the ${word} number with letters, numbers, - and / only (40 at most).`);
    const { data, error } = await this.supabase.from(table).select("*").eq(column, number);
    if (error) throw new Error(friendlyDbError(`checking the ${word} number`, error));
    for (const row of (data || []) as any[]) {
      if (row.id === id) continue;
      if (row.status !== "CANCELLED") throw new Error(`Number ${number} is already used on the ${word} of ${row.customer_name || "another customer"}. Type another number.`);
      const { error: e } = await this.supabase.from(table).update({ [column]: `${number} (cancelled ${String(row.id).slice(0, 4)})` }).eq("id", row.id);
      if (e) throw new Error(friendlyDbError(`freeing the ${word} number`, e));
    }
    return number;
  }

  /**
   * Change "Billed to" (name, phone, address, GST no.) and "Shipped to" (name, address) on one bill.
   * Only this bill changes, not the customer's saved details. A finished bill: owner or admin only.
   */
  async changeBillParties(
    billId: string,
    input: BillParties & { allowFinished?: boolean; customerId?: string },
    actor?: any
  ): Promise<Bill> {
    const bill = await this.getBill(billId);
    if (!bill) throw new Error("Bill not found.");
    if (bill.status === "CANCELLED") throw new Error("A cancelled bill cannot be changed.");
    if (bill.status === "CLOSED" && !input.allowFinished) throw new Error("Only the owner or admin can change a finished bill.");

    const txt = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    const multi = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean).join("\n").slice(0, max);
    const name = txt(input.customerName, 120);
    if (!name) throw new Error("Type the Billed to name.");
    // A phone number that was not touched stays as it is, also an old one like "0" or a landline
    const phoneBefore = String(bill.customerPhone ?? "").trim();
    const phoneStays = String(input.customerPhone ?? "").trim() === phoneBefore;
    const phone = phoneStays ? phoneBefore : String(input.customerPhone ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    if (phone && !phoneStays && phone.length !== 10) throw new Error("Type a 10-digit phone number, or leave it empty.");
    const address = multi(input.customerAddress, 500);
    const gstin = txt(input.customerGstin, 20).toUpperCase().replace(/\s+/g, "");
    if (gstin && gstin !== String(bill.customerGstin || "").toUpperCase()) {
      const check = checkGstin(gstin);
      if (!check.isValid) throw new Error(`GST no. ${gstin}: ${check.problem || "this is not a valid GST number."} Check it, or leave it empty.`);
    }
    const shipName = txt(input.shipToName, 120);
    const shipAddress = multi(input.shipToAddress, 500);

    const changes: string[] = [];
    const note = (label: string, before: unknown, after: string) => {
      const b = String(before ?? "").trim();
      if (b !== after) changes.push(`${label} ${b || "empty"} → ${after || "empty"}`);
    };
    note("Billed to name", bill.customerName, name);
    note("phone", bill.customerPhone, phone);
    note("address", bill.customerAddress, address);
    note("GST no.", bill.customerGstin, gstin);
    note("Shipped to name", bill.shipToName, shipName);
    note("Shipped to address", bill.shipToAddress, shipAddress);
    // Another customer was picked: the bill, its payments, delivery challans and returns go to that customer
    let customerId: string | null = null;
    if (input.customerId && input.customerId !== bill.customerId) {
      customerId = await this.ensureCustomerId({ customerId: input.customerId, customerName: name, customerPhone: phone, customerAddress: address, customerGstin: gstin || null, companyId: bill.companyId });
      if (customerId === bill.customerId) customerId = null;
      else if (changes.length === 0) changes.push("moved to another customer");
    }
    if (changes.length === 0) return bill;
    if (customerId) {
      const { data: passes, error: gpErr } = await this.supabase.from("gate_passes").update({ customer_id: customerId, customer_name: name }).eq("bill_id", billId).select("id");
      if (gpErr) throw new Error(friendlyDbError("moving the delivery challans to the customer", gpErr));
      const { error: payErr } = await this.supabase.from("payments").update({ customer_id: customerId }).eq("bill_id", billId);
      if (payErr) throw new Error(friendlyDbError("moving the payments to the customer", payErr));
      const passIds = ((passes || []) as { id: string }[]).map((g) => g.id);
      if (passIds.length > 0) {
        const { error: retErr } = await this.supabase.from("returns").update({ customer_id: customerId }).in("gate_pass_id", passIds);
        if (retErr) throw new Error(friendlyDbError("moving the returns to the customer", retErr));
      }
    }

    const updated = await this.updateBill(
      billId,
      {
        ...(customerId ? { customerId } : {}),
        customerName: name,
        customerPhone: phone,
        customerAddress: address,
        customerGstin: gstin || null,
        shipToName: shipName || null,
        shipToAddress: shipAddress || null,
        // Changed after it was sent: the bill page asks staff to send the new bill again
        ...(bill.sentAt ? { changedAfterSentAt: new Date().toISOString() } : {}),
      } as any,
      actor
    );
    await this.recordAuditLog({
      entityType: "BILL",
      entityId: bill.id,
      entityNumber: bill.billNumber,
      customerName: name,
      action: "BILL_PARTIES_CHANGED",
      actionLabel: "Billed to / Shipped to changed",
      actor,
      details: { summary: `Bill #${bill.billNumber}: ${changes.join("; ")}`, changes },
    });
    return updated;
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
    if (this.executorOverride) return this.executeReversePayment(paymentId, reason, actorId);
    return this.withTransaction((txStore) => txStore.executeReversePayment(paymentId, reason, actorId));
  }

  async executeReversePayment(paymentId: string, reason: string, actorId?: any): Promise<Payment> {
    const why = String(reason || "").trim();
    if (!why) throw new Error("Please write why this payment is being taken back.");
    const readPayment = async (lock: boolean): Promise<any> => {
      let query: any = this.supabase.from("payments").select("*").eq("id", paymentId);
      if (lock && typeof query.forUpdate === "function") query = query.forUpdate();
      const { data, error } = await query.maybeSingle();
      if (error) throw new Error(friendlyDbError("reading the payment", error));
      if (!data) throw new Error("Payment not found.");
      return data;
    };
    let row = await readPayment(false);
    let bill: Bill | null = null;
    if (this.executorOverride) {
      // The bill first, then the payment (the order used everywhere), then look again: someone may just have taken it back
      if (row.bill_id) bill = (await this.getBill(row.bill_id, { forUpdate: true })) || null;
      row = await readPayment(true);
    }
    if (row.is_reversed) throw new Error("This payment was already taken back.");
    const actor = this.resolveActor(actorId);

    if (row.bill_id) {
      if (!bill) bill = (await this.getBill(row.bill_id)) || null;
      if (bill?.status === "CANCELLED") throw new Error("This bill is cancelled, so its payments cannot be changed.");
      // A payment on a finished bill can be taken back too: the bill then has money to collect, so it opens again (below)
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

    let reopened = false;
    if (bill) {
      const wasFinished = bill.status === "CLOSED";
      this.recalculateBillFinancials(bill, await this.getPayments(bill.id));
      reopened = wasFinished && (Number(bill.balanceDue || 0) > 0.005 || Number(bill.customerCredit || 0) > 0.005);
      await this.updateBill(bill.id, {
        amountPaid: bill.amountPaid,
        advancePaid: bill.advancePaid,
        securityDepositHeld: bill.securityDepositHeld,
        balanceDue: bill.balanceDue,
        customerCredit: bill.customerCredit,
        paymentStatus: bill.paymentStatus,
        grandTotal: bill.grandTotal,
        amountInWords: bill.amountInWords,
        ...(reopened ? { status: "ISSUED" as const } : {}),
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
    if (bill && reopened) {
      await this.recordAuditLog({
        entityType: "BILL",
        entityId: bill.id,
        entityNumber: bill.billNumber,
        customerName: bill.customerName,
        action: "BILL_REOPENED",
        actionLabel: "Bill opened again",
        actor,
        details: {
          summary:
            Number(bill.balanceDue || 0) > 0.005
              ? `Bill #${bill.billNumber} opened again: payment ${row.payment_number} was taken back, so ${formatINR(bill.balanceDue)} is to pay`
              : `Bill #${bill.billNumber} opened again: ${row.payment_number} was taken back, so ${formatINR(Number(bill.customerCredit || 0))} is to give back`,
          reason: "Payment taken back on a finished bill",
        },
      });
    }

    const { data: after } = await this.supabase.from("payments").select("*").eq("id", paymentId).maybeSingle();
    return mapPaymentFromRow(after || row);
  }

  // ==========================================================================
  // OPERATIONS: DELIVERY CHALLANS & RETURNS
  // ==========================================================================
  async getGatePasses(): Promise<GatePass[]> {
    const { data, error } = await this.supabase
      .from("gate_passes")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(friendlyDbError("fetching delivery challans", error));
    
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
    if (error) throw new Error(friendlyDbError("fetching delivery challans for bill", error));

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
        throw new Error(`Bill ${bill.billNumber} is cancelled, so no goods can go out on it.`);
      }
      if (bill.status === "CLOSED") {
        throw new Error(`Bill ${bill.billNumber} is finished. The owner or admin can open it again first if more goods must go out.`);
      }
      // An old bill brought in with Import old records: its goods went out and came back long ago
      if (isImportedBill(bill)) {
        throw new Error(IMPORTED_BILL_NO_DISPATCH);
      }

      // Goods can go out in more than one trip, but never more of an item than the bill has:
      // each trip may send at most (quantity on the bill − already sent on earlier trips).
      const ordered = new Map<string, { name: string; qty: number }>();
      const billLines: any[] =
        bill.documentLines && bill.documentLines.length > 0 ? bill.documentLines : (bill.branches || []).flatMap((b) => b.items || []);
      for (const l of billLines) {
        if (l.entryType === "note" || !l.productId) continue;
        const cur = ordered.get(l.productId) || { name: l.itemName || "Item", qty: 0 };
        cur.qty += Math.max(0, Number(l.quantity) || 0);
        ordered.set(l.productId, cur);
      }
      const alreadySent = new Map<string, number>();
      const existingGps = await this.getGatePassesByBillId(data.billId);
      for (const gp of existingGps || []) {
        for (const gi of gp.items || []) {
          if (!gi.productId) continue;
          alreadySent.set(gi.productId, (alreadySent.get(gi.productId) || 0) + Number(gi.quantityDispatched || 0));
        }
      }
      const requested = new Map<string, number>();
      const cleanItems: any[] = [];
      for (const it of Array.isArray(data.items) ? data.items : []) {
        if (!it || it.entryType === "note") continue;
        const raw = it.quantityDispatched ?? it.quantity;
        const q = Number(raw);
        if (!Number.isFinite(q) || !Number.isInteger(q) || q < 0) {
          throw new Error(`"${it.itemName || "Item"}": type a whole number of pieces to send (0, 1, 2 …).`);
        }
        if (q === 0) continue;
        if (!it.productId || !ordered.has(it.productId)) {
          throw new Error(`"${it.itemName || "Item"}" is not on this bill, so it cannot be sent on it.`);
        }
        requested.set(it.productId, (requested.get(it.productId) || 0) + q);
        cleanItems.push({ ...it, quantityDispatched: q, quantity: q });
      }
      for (const [pid, q] of requested) {
        const o = ordered.get(pid)!;
        const left = Math.max(0, o.qty - (alreadySent.get(pid) || 0));
        if (q > left) {
          throw new Error(
            left > 0
              ? `You can send at most ${left} more ${o.name} on this bill (the bill has ${o.qty}, ${o.qty - left} already sent).`
              : `All ${o.qty} ${o.name} on this bill have already been sent.`
          );
        }
      }
      if (cleanItems.length === 0) {
        const anyLeft = Array.from(ordered.entries()).some(([pid, o]) => o.qty - (alreadySent.get(pid) || 0) > 0);
        throw new Error(anyLeft ? "Type how many pieces to send first." : "All the goods on this bill have already been sent.");
      }
      data = { ...data, items: cleanItems };
    }

    // 2. Lock company row and generate unique delivery challan number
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

    if (error) throw new Error(friendlyDbError("creating delivery challan", error));

    const createdItems: GatePassItem[] = [];
    const shortfalls: Array<{ productId: string; productName: string; requested: number; recordedAvailable: number; shortfall: number }> = [];
    // Anyone allowed to dispatch may go beyond the recorded stock; every shortfall is audited (below).
    const dispatchActor = this.resolveActor(data.actor);
    const shortfallReason = String(data.stockShortfallReason || "").trim() || "Dispatched beyond recorded stock";
    if (data.items && Array.isArray(data.items) && data.items.length > 0) {
      for (const it of data.items) {
        const qty = Number(it.quantityDispatched ?? it.quantity ?? 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        if (!Number.isInteger(qty)) throw new Error(`"${it.itemName || "Item"}": type a whole number of pieces to send.`);
        const gpItemId = toValidUuid(it.id);

        if (it.productId) {
          // 3a. Lock product row and re-read stock quantities
          const prod = await this.getProduct(it.productId, { forUpdate: Boolean(this.executorOverride) });
          if (!prod) {
            throw new Error(`"${it.itemName || "An item"}" is no longer in the item list, so it cannot be sent. Ask the owner to check the item list.`);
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

          if (gpItemErr) throw new Error(friendlyDbError("inserting delivery challan item", gpItemErr));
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
              notes: `Total owned raised ${oldOwned} → ${newOwned}: Delivery Challan ${gatePassNumber} sent more ${prod.name} than the stock showed`,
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
                ? `Dispatched ${qty} units under Delivery Challan ${gatePassNumber}; only ${Math.min(currentAvail, qty)} were recorded as available - STOCK EXCEPTION for ${shortfall} (${shortfallReason})`
                : `Dispatched ${qty} units under Delivery Challan ${gatePassNumber}`,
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

          if (gpItemErr) throw new Error(friendlyDbError("inserting delivery challan item", gpItemErr));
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
          summary: `${dispatchActor.name} dispatched more than the recorded available stock under Delivery Challan #${gatePassNumber}: ${shortfallReason}`,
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
          actionLabel: `Delivery Challan Dispatched (${gatePassNumber})`,
          actor: resolvedActor,
          details: {
            summary: `Dispatched equipment under Delivery Challan #${gatePassNumber} by ${resolvedActor.name} (${resolvedActor.role})`,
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
    if (!trimmed) return undefined;
    // A bare username also matches the login email a username-only account gets (<username>@tamilnadusuppliers.com).
    const emailToSearch = trimmed.includes("@") ? trimmed : `${trimmed}@tamilnadusuppliers.com`;

    // Exact matches only (case does not matter); never "starts with", so "adm" can never open "administrator".
    const { data: byEmail, error } = await this.supabase
      .from("users")
      .select("*")
      .ilike("email", escapeLike(emailToSearch))
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(friendlyDbError("fetching user", error));
    let data = byEmail;

    if (!data && !trimmed.includes("@")) {
      const byUsername = await this.supabase
        .from("users")
        .select("*")
        .ilike("username", escapeLike(trimmed))
        .limit(1)
        .maybeSingle();
      if (byUsername.error) throw new Error(friendlyDbError("fetching user", byUsername.error));
      data = byUsername.data;
    }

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
    // Spaces before and after are dropped, the same as at sign-in, so the typed password always works.
    const plainPassword = typeof data.password === "string" ? data.password.trim() : "";
    if (!data.passwordHash && plainPassword.length < 6) {
      throw new Error("Password must be at least 6 characters.");
    }
    // A username-only account uses its username as the login email (the page allows email OR username)
    // (login maps a bare username to <username>@tamilnadusuppliers.com, so store it in that form)
    const loginEmail = emailInput || `${usernameInput}@tamilnadusuppliers.com`;
    const loginUsername = usernameInput || emailInput.split("@")[0];
    const sameEmail = await this.supabase.from("users").select("id").eq("email", loginEmail).limit(1).maybeSingle();
    const sameUsername = loginUsername
      ? await this.supabase.from("users").select("id").ilike("username", escapeLike(loginUsername)).limit(1).maybeSingle()
      : { data: null };
    if (sameEmail.data || sameUsername.data) {
      throw new Error("An account with this email or username already exists.");
    }

    const id = data.id || crypto.randomUUID();
    const passwordHash = plainPassword ? await bcrypt.hash(plainPassword, 10) : data.passwordHash;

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
      let email = String(clean.email ?? "").trim().toLowerCase();
      if (!email) {
        // Email left blank: like a new username-only account, the login email is <username>@tamilnadusuppliers.com
        const typed = String(clean.username ?? "").trim().toLowerCase();
        const uname = typed || (await this.getUser(id))?.username || "";
        if (!uname) throw new Error("Type an email or a username.");
        email = `${uname}@tamilnadusuppliers.com`;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Email address is not valid.");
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
    let passwordReset = false;
    if (password !== undefined && password !== null && password !== "") {
      const plain = typeof password === "string" ? password.trim() : "";
      if (plain.length < 6) throw new Error("Password must be at least 6 characters.");
      clean.passwordHash = await bcrypt.hash(plain, 10);
      clean.mustChangePassword = true;
      passwordReset = true;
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
    if (passwordReset) await this.endUserSessions(id, "Password reset by the Super Admin");
    return mapUserFromRow(updated, false);
  }

  /**
   * Signs a person out everywhere (their open sessions stop working at once), e.g. after the Super Admin
   * resets their password: they must sign in again with the new password and then choose their own.
   */
  private async endUserSessions(userId: string, reason: string): Promise<void> {
    const { error } = await this.supabase
      .from("sessions")
      .update({ status: "REJECTED", rejected_at: new Date().toISOString(), rejected_by: reason })
      .eq("user_id", userId)
      .eq("status", "ACTIVE");
    if (error) throw new Error(friendlyDbError("signing the person out", error));
  }

  /** True when the person has made or changed bills, quotations or payments (seen in the history). */
  private async userHasRecords(user: User): Promise<boolean> {
    for (const table of ["bills", "quotations", "payments"]) {
      const { data, error } = await this.supabase.from(table).select("id").eq("created_by", user.id).limit(1);
      if (error) throw new Error(friendlyDbError("checking the person's records", error));
      if (Array.isArray(data) && data.length > 0) return true;
    }
    const lookups: [string, string][] = [["actor_id", user.id]];
    if (user.username) lookups.push(["actor_username", user.username]);
    for (const [column, value] of lookups) {
      const { data, error } = await this.supabase
        .from("audit_logs")
        .select("id")
        .eq(column, value)
        .in("entity_type", ["BILL", "QUOTATION", "PAYMENT"])
        .limit(1);
      if (error) throw new Error(friendlyDbError("checking the person's records", error));
      if (Array.isArray(data) && data.length > 0) return true;
    }
    return false;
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
    if (!user) throw new Error("Account not found.");
    if (user.role === "SUPER_ADMIN") {
      throw new Error("Forbidden: The Super Administrator account cannot be deleted.");
    }
    // Their name must stay on the bills, quotations and payments they made.
    if (await this.userHasRecords(user)) {
      throw new Error(`${user.name} has made bills, quotations or payments, so the account cannot be deleted. Switch the account off instead.`);
    }

    const { error } = await this.supabase.from("users").delete().eq("id", id);
    if (error) throw new Error(friendlyDbError("deleting user", error));
    return true;
  }

  async toggleUserStatus(id: string, actorRole?: string): Promise<User> {
    const user = await this.getUser(id);
    if (!user) throw new Error("User not found");
    // Same rule as Edit account: a Super Admin may be switched off, but never the last active one
    // (updateUser -> assertActiveSuperAdminRemains refuses that).
    const newStatus = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    return this.updateUser(id, { status: newStatus }, actorRole);
  }

  async resetUserPassword(id: string, newPassword: string, actorRole?: string): Promise<boolean> {
    if (actorRole && actorRole !== "SUPER_ADMIN") {
      throw new Error("Forbidden: Only Super Administrator can reset user passwords.");
    }

    // updateUser hashes the trimmed password, asks for a new one at the next sign-in and signs the person out
    // everywhere, so a session opened with the old password stops working at once.
    const pw = String(newPassword || "").trim();
    if (pw.length < 6) throw new Error("Password must be at least 6 characters.");
    await this.updateUser(id, { password: pw }, actorRole);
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
      query = query.eq("status", filter.status === "SIGNED_OUT" ? "INACTIVE" : filter.status);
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
    // The database did not answer: that is an error (500, try again), not "no such session", which would sign everybody out
    if (error) throw new Error(friendlyDbError("checking the sign-in", error));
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
      .update({ status: "INACTIVE", last_activity_at: new Date().toISOString() }) // the database's word for signed out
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
  /** @param of true for the company whose figures are wanted; left out = all companies */
  async getDashboardSummary(of: (companyId: string | null | undefined) => boolean = () => true): Promise<any> {
    const [allBills, allQuotations, products, allPayments] = await Promise.all([
      this.getBills(),
      this.getQuotations(),
      this.getProducts(),
      this.getPayments(),
    ]);
    const bills = allBills.filter((b) => of(b.companyId));
    const quotations = allQuotations.filter((q) => of(q.companyId));
    const payments = allPayments.filter((p) => of(p.companyId));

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

