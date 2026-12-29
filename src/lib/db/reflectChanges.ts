// ============================================================================
// CHANGES THAT FOLLOW ON OLD RECORDS
// When a company, customer, item or vendor is changed, the copy of its details kept on old bills, quotations,
// delivery challans, payments and purchases changes too. The caller runs this inside the same transaction as the
// change itself, so either everything changes or nothing does.
//
// Rules (owner's decisions):
//  - Bill numbers never change (an issued invoice keeps its number; a new prefix is only for new bills).
//  - GSTIN and anything that decides tax (GST type, state, state code, place of supply, PAN, rates) stay as
//    they were on old bills. Only details that are shown / printed follow.
//  - A copy that was changed on purpose on one document (it no longer equals the old value) is kept.
//  - Money, dates, numbers, quantities and statuses are never touched, and documents' updated_at is left alone.
// ============================================================================

import { friendlyDbError } from "./friendlyError";
import { phoneDigits } from "@/lib/utils/phone";

/** What the user sees when the copies could not be changed (the whole change was undone). */
export const REFLECT_FAILED_MESSAGE = "The change could not be put on the old bills, so nothing was changed. Please try again.";

/**
 * Company details that are only shown or printed. These follow on every old bill, quotation and delivery challan of the
 * company. Left out on purpose: gstin, gstType, pan, state, stateCode, placeOfSupply (tax), the number prefixes
 * and counters (bill numbers never change), notes, isActive and dates. The terms follow too, but a bill whose terms
 * were typed on the bill itself (footTerms) keeps those.
 */
export const COMPANY_DISPLAY_FIELDS = [
  "name",
  "displayName",
  "address",
  "phone",
  "email",
  "bankName",
  "bankAccountNo",
  "bankBranch",
  "bankIfsc",
  "authorizedSignatoryTitle",
  "logoUrl",
  "sacCode",
  "termsAndConditions",
] as const;

export type CompanyDisplayField = (typeof COMPANY_DISPLAY_FIELDS)[number];

const plain = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/** Which shown / printed company details differ between two versions of the company. */
export function changedCompanyFields(before: Record<string, any>, after: Record<string, any>): CompanyDisplayField[] {
  return COMPANY_DISPLAY_FIELDS.filter((k) => plain(before?.[k]) !== plain(after?.[k]));
}

/**
 * A document's company copy with the company's new shown / printed details; everything else (GSTIN, GST type,
 * state, prefixes, ...) stays as it was. `onlyKeysAlreadyThere`: for the short copy kept on delivery challans, only the
 * details that copy already has are changed. Null when nothing changes.
 */
export function companySnapshotWithNewDetails(
  snapshot: unknown,
  company: Record<string, any>,
  onlyKeysAlreadyThere = false
): Record<string, any> | null {
  // A document without a company copy is left as it is (a copy is never made up from today's details)
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const snap = snapshot as Record<string, any>;
  const next: Record<string, any> = { ...snap };
  let changed = false;
  for (const key of COMPANY_DISPLAY_FIELDS) {
    const had = Object.prototype.hasOwnProperty.call(snap, key);
    const value = company[key] === undefined ? null : company[key];
    if (!had && (onlyKeysAlreadyThere || plain(value) === "")) continue;
    if (plain(snap[key]) === plain(value)) continue;
    next[key] = value;
    changed = true;
  }
  return changed ? next : null;
}

/** Same name: no case, no extra spaces. */
export function sameText(a: unknown, b: unknown): boolean {
  return plain(a).trim().replace(/\s+/g, " ").toLowerCase() === plain(b).trim().replace(/\s+/g, " ").toLowerCase();
}

/** Same phone: digits only ("+91 98765 43210" = "9876543210"); no phone and "0000000000" are the same (none). */
export function samePhoneOrBothEmpty(a: unknown, b: unknown): boolean {
  return phoneDigits(plain(a)) === phoneDigits(plain(b));
}

/** "Tamil Nadu" / "Tamil Nadu, India" were put in when no address was typed: they count as no address. */
const STAND_IN_ADDRESSES = new Set(["", "tamil nadu", "tamil nadu, india", "tamil nadu india"]);

/** An address for matching: no case, line breaks and extra spaces count as one space; a stand-in is empty. */
export function addressKey(v: unknown): string {
  const key = plain(v)
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .trim()
    .replace(/[\s,.]+$/, "")
    .toLowerCase();
  return STAND_IN_ADDRESSES.has(key) ? "" : key;
}

export function sameAddress(a: unknown, b: unknown): boolean {
  return addressKey(a) === addressKey(b);
}

/** Same size: no case, no extra spaces; no size and an empty size are the same. */
export function sameSize(a: unknown, b: unknown): boolean {
  return sameText(a, b);
}

/**
 * Item lines of a quotation / bill (document_lines, or the items of a branch) with the item's new size on every
 * line of that item that still shows its old size. Note lines, other items and everything else stay. Null when
 * no line changes.
 */
export function resizeItemOnLines(lines: unknown, productId: string, oldSize: unknown, newSize: string | null): any[] | null {
  if (!Array.isArray(lines)) return null;
  let changed = false;
  const out = lines.map((line: any) => {
    if (!line || typeof line !== "object" || line.entryType === "note") return line;
    if (String(line.productId || "") !== productId) return line;
    if (!sameSize(line.sizeSpec, oldSize) || plain(line.sizeSpec) === plain(newSize)) return line;
    changed = true;
    return { ...line, sizeSpec: newSize };
  });
  return changed ? out : null;
}

/** Branch lists of a quotation / bill with `linesOf` applied to each branch's items. Null when nothing changes. */
export function patchBranchItems(branches: unknown, linesOf: (items: unknown) => any[] | null): any[] | null {
  if (!Array.isArray(branches)) return null;
  let changed = false;
  const out = branches.map((b: any) => {
    const items = b && typeof b === "object" ? linesOf(b.items) : null;
    if (!items) return b;
    changed = true;
    return { ...b, items };
  });
  return changed ? out : null;
}

/**
 * Changes rows of one table: reads the rows (only those with `filter` when given), and for the rows `patchOf`
 * wants to change reads them again locked (`lock`, inside a transaction) so a save made at the same moment is
 * not overwritten, then writes only the changed columns. Rows that get the very same change are written
 * together. Returns the ids of the rows changed.
 */
export async function patchRows(
  exec: any,
  table: string,
  columns: string,
  patchOf: (row: any) => Record<string, any> | null,
  options: { filter?: { column: string; value: string }; lock?: boolean; action?: string } = {}
): Promise<string[]> {
  const action = options.action || `changing the old ${table.replace(/_/g, " ")}`;
  const select = () => {
    let q = exec.from(table).select(`id, ${columns}`);
    if (options.filter) q = q.eq(options.filter.column, options.filter.value);
    return q;
  };
  const { data, error } = await select();
  if (error) throw new Error(friendlyDbError(`reading ${table.replace(/_/g, " ")}`, error));
  const wanted = (Array.isArray(data) ? data : []).filter((r: any) => patchOf(r)).map((r: any) => r.id);
  const changedIds: string[] = [];
  for (let i = 0; i < wanted.length; i += 200) {
    let query = exec.from(table).select(`id, ${columns}`).in("id", wanted.slice(i, i + 200));
    if (options.lock && typeof (query as any).forUpdate === "function") query = (query as any).forUpdate();
    const { data: locked, error: lockError } = await query;
    if (lockError) throw new Error(friendlyDbError(`reading ${table.replace(/_/g, " ")}`, lockError));

    // Rows getting the same change are written in one go
    const groups = new Map<string, { patch: Record<string, any>; ids: string[] }>();
    for (const row of Array.isArray(locked) ? locked : []) {
      const patch = patchOf(row);
      if (!patch) continue;
      const key = JSON.stringify(patch);
      const group = groups.get(key) || { patch, ids: [] };
      group.ids.push(String(row.id));
      groups.set(key, group);
    }
    for (const { patch, ids } of groups.values()) {
      const { error: updError } = await exec.from(table).update(patch).in("id", ids).select("id");
      if (updError) throw new Error(friendlyDbError(action, updError));
      changedIds.push(...ids);
    }
  }
  return changedIds;
}
