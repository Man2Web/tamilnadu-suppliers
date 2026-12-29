import type { DamageMissingIncident, IncidentChargeStatus } from "./types";

/**
 * Once goods have left on a delivery challan, the delivery challan items hold the real return counts and the bill's
 * damage/missing records ("incidents") hold the charge decisions. These helpers turn those two sources
 * into the per-line numbers that the bill page, Make Bill and the printed bill show, so no screen
 * relies on older copies saved inside the bill lines.
 */

export type ReturnCounts = { good: number; damaged: number; missing: number };

/** The fields of a bill line these helpers read; other fields are passed through unchanged */
export type ReturnLine = {
  productId?: string | null;
  quantity?: number;
  entryType?: string;
  damageNotes?: string | null;
  missingNotes?: string | null;
};

const num = (v: unknown) => Math.max(0, Number(v) || 0);

/** Approved damage and missing charges, counted once from the bill's damage/missing records */
export function chargesFromIncidents(incidents: DamageMissingIncident[] | undefined | null): { damage: number; missing: number } {
  let damage = 0;
  let missing = 0;
  for (const inc of incidents || []) {
    if (inc.chargeApprovalStatus !== "ADD_CHARGE") continue;
    const amt = num(inc.finalApprovedCharge);
    if (inc.type === "DAMAGED") damage += amt;
    else if (inc.type === "MISSING") missing += amt;
  }
  return { damage: Math.round(damage * 100) / 100, missing: Math.round(missing * 100) / 100 };
}

/**
 * Shares the recorded counts for each item out over the bill lines for that item, in order,
 * so a bill with the same item on two lines does not count the returns twice.
 * Damaged and missing pieces are placed first, then good ones; anything left goes on the last line.
 */
export function allocateRecordedReturns<T extends { productId?: string | null; quantity?: number; entryType?: string }>(
  lines: T[],
  recordedByProduct: Map<string, ReturnCounts>
): ReturnCounts[] {
  const left = new Map<string, ReturnCounts>();
  for (const [pid, rec] of recordedByProduct) left.set(pid, { ...rec });
  const lastIndex = new Map<string, number>();
  lines.forEach((l, i) => {
    if (l.entryType !== "note" && l.productId) lastIndex.set(l.productId, i);
  });

  return lines.map((l, i) => {
    if (l.entryType === "note" || !l.productId) return { good: 0, damaged: 0, missing: 0 };
    const rem = left.get(l.productId);
    if (!rem) return { good: 0, damaged: 0, missing: 0 };
    if (lastIndex.get(l.productId) === i) {
      const all = { ...rem };
      rem.good = rem.damaged = rem.missing = 0;
      return all;
    }
    let room = num(l.quantity);
    const take = (k: keyof ReturnCounts) => {
      const t = Math.min(room, rem[k]);
      rem[k] -= t;
      room -= t;
      return t;
    };
    const damaged = take("damaged");
    const missing = take("missing");
    const good = take("good");
    return { good, damaged, missing };
  });
}

export type ChargeSummary = { status: IncidentChargeStatus; amount: number; notes: string };

/** One charge decision per item and type: pending if any record is pending, charged if any is charged */
export function incidentSummaryByProduct(
  incidents: DamageMissingIncident[] | undefined | null
): Map<string, { DAMAGED?: ChargeSummary; MISSING?: ChargeSummary }> {
  const out = new Map<string, { DAMAGED?: ChargeSummary; MISSING?: ChargeSummary }>();
  for (const inc of incidents || []) {
    if (!inc.productId || (inc.type !== "DAMAGED" && inc.type !== "MISSING") || num(inc.quantityAffected) <= 0) continue;
    const entry = out.get(inc.productId) || {};
    const cur = entry[inc.type] || { status: "NO_CHARGE" as IncidentChargeStatus, amount: 0, notes: "" };
    const st = inc.chargeApprovalStatus;
    if (st === "PENDING_DECISION") cur.status = "PENDING_DECISION";
    else if (st === "ADD_CHARGE" && cur.status !== "PENDING_DECISION") cur.status = "ADD_CHARGE";
    cur.amount += st === "ADD_CHARGE" ? num(inc.finalApprovedCharge) : st === "PENDING_DECISION" ? num(inc.proposedCharge) : 0;
    if (inc.description && !cur.notes) cur.notes = inc.description;
    entry[inc.type] = cur;
    out.set(inc.productId, entry);
  }
  for (const entry of out.values()) {
    for (const s of [entry.DAMAGED, entry.MISSING]) if (s) s.amount = Math.round(s.amount * 100) / 100;
  }
  return out;
}

/**
 * Fills each line's return counts and charge decisions from the delivery challan counts and the damage/missing records.
 * The charge for an item goes on the first line that holds its damaged (or missing) pieces.
 */
export function applyRecordedReturnsToLines<T extends ReturnLine>(
  lines: T[],
  recordedByProduct: Map<string, ReturnCounts>,
  incidents: DamageMissingIncident[] | undefined | null
): T[] {
  const counts = allocateRecordedReturns(lines, recordedByProduct);
  const summary = incidentSummaryByProduct(incidents);
  const chargedOnce = new Set<string>();
  return lines.map((line, i) => {
    if (line.entryType === "note" || !line.productId) return line;
    const c = counts[i];
    const s = summary.get(line.productId) || {};
    const decide = (type: "DAMAGED" | "MISSING", qty: number) => {
      if (qty <= 0) return { status: "NO_CHARGE" as IncidentChargeStatus, amount: 0, notes: "" };
      const sum = s[type];
      if (!sum) return { status: "PENDING_DECISION" as IncidentChargeStatus, amount: 0, notes: "" };
      const key = `${line.productId}:${type}`;
      if (chargedOnce.has(key)) {
        // Already charged on an earlier line of the same item: nothing more to decide here.
        return { status: "NO_CHARGE" as IncidentChargeStatus, amount: 0, notes: "Charged on the line above" };
      }
      chargedOnce.add(key);
      return { ...sum };
    };
    const dmg = decide("DAMAGED", c.damaged);
    const mis = decide("MISSING", c.missing);
    return {
      ...line,
      quantityReturnedGood: c.good,
      returnedGoodQuantity: c.good,
      quantityDamaged: c.damaged,
      quantityMissing: c.missing,
      quantityPhysicallyReturned: c.good + c.damaged,
      damageChargeDecision: dmg.status,
      damageChargeAmount: dmg.amount,
      missingChargeDecision: mis.status,
      missingChargeAmount: mis.amount,
      damageNotes: line.damageNotes || dmg.notes || "",
      missingNotes: line.missingNotes || mis.notes || "",
    };
  });
}
