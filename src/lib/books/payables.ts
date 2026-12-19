// ============================================================================
// What we owe vendors. A vendor's balance = their purchases' totals - every
// payment made to them. For each purchase, payments made against it count
// first; payments made to the vendor without naming a purchase (and any
// amount paid over a purchase's total) clear their oldest purchases first.
// ============================================================================

import type { Purchase, PurchasePaymentStatus, VendorPayment } from "@/lib/types/modules";

export interface PurchasePaymentState {
  paid: number;
  balance: number;
  status: PurchasePaymentStatus;
}

export interface VendorBalance {
  key: string;
  vendorId: string | null;
  name: string;
  purchased: number;
  paid: number;
  /** Positive: we owe them. Negative: we paid them in advance. */
  balance: number;
  purchaseCount: number;
  unpaidCount: number;
  oldestUnpaidDate: string | null;
}

export interface Payables {
  purchases: Record<string, PurchasePaymentState>;
  vendors: VendorBalance[];
  totalOwed: number;
  vendorsOwed: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** A vendor name for matching: no case, no extra spaces ("  Sri  murugan " = "Sri Murugan"). */
export const vendorNameKey = (name?: string | null) => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();

/** Same vendor whether it was picked from the vendor list or typed by name. */
export function vendorKey(vendorId?: string | null, vendorName?: string | null): string {
  if (vendorId) return `id:${vendorId}`;
  return `name:${vendorNameKey(vendorName)}`;
}

/**
 * Purchases and payments saved with a typed vendor name (no vendor picked) are counted under the
 * vendor of the same name in the vendor list, so one vendor is never counted twice. An active vendor
 * wins; a name shared by two vendors is left as it is.
 */
export function linkTypedVendors<T extends { vendorId?: string | null; vendorName: string }>(
  rows: T[],
  vendors: Array<{ id: string; name: string; isActive?: boolean }>
): T[] {
  const pick = (list: typeof vendors) => {
    const byName = new Map<string, string | null>();
    for (const v of list) {
      const k = vendorNameKey(v.name);
      if (k) byName.set(k, byName.has(k) ? null : v.id);
    }
    return byName;
  };
  const active = pick(vendors.filter((v) => v.isActive !== false));
  const any = pick(vendors);
  return rows.map((r) => {
    if (r.vendorId) return r;
    const k = vendorNameKey(r.vendorName);
    const id = active.has(k) ? active.get(k) : any.get(k);
    return id ? { ...r, vendorId: id } : r;
  });
}

export function statusOf(total: number, paid: number): PurchasePaymentStatus {
  if (total - paid <= 0.005) return "PAID";
  if (paid > 0.005) return "PART_PAID";
  return "NOT_PAID";
}

export function computePayables(purchases: Purchase[], payments: VendorPayment[]): Payables {
  const byId = new Map(purchases.map((p) => [p.id, p]));
  // A purchase's vendor key, also used for payments made against that purchase.
  const keyOfPurchase = (p: Purchase) => vendorKey(p.vendorId, p.vendorName);

  const linked = new Map<string, number>();
  const pool = new Map<string, number>(); // vendor key -> money not yet matched to a purchase
  const paidTo = new Map<string, number>();
  for (const pay of payments) {
    const amount = num(pay.amount);
    const purchase = pay.purchaseId ? byId.get(pay.purchaseId) : undefined;
    const key = purchase ? keyOfPurchase(purchase) : vendorKey(pay.vendorId, pay.vendorName);
    paidTo.set(key, (paidTo.get(key) || 0) + amount);
    if (purchase) linked.set(purchase.id, (linked.get(purchase.id) || 0) + amount);
    else pool.set(key, (pool.get(key) || 0) + amount);
  }

  // Money paid over a purchase's total goes to that vendor's pool.
  const state: Record<string, PurchasePaymentState> = {};
  for (const p of purchases) {
    const total = num(p.totalAmount);
    const got = linked.get(p.id) || 0;
    if (got > total) {
      const key = keyOfPurchase(p);
      pool.set(key, (pool.get(key) || 0) + (got - total));
    }
    state[p.id] = { paid: Math.min(got, total), balance: 0, status: "NOT_PAID" };
  }

  // Oldest purchases first.
  const ordered = purchases
    .slice()
    .sort((a, b) => String(a.purchaseDate).localeCompare(String(b.purchaseDate)) || String(a.purchaseNumber).localeCompare(String(b.purchaseNumber)));
  for (const p of ordered) {
    const key = keyOfPurchase(p);
    const s = state[p.id];
    const left = num(p.totalAmount) - s.paid;
    const available = pool.get(key) || 0;
    if (left > 0 && available > 0) {
      const use = Math.min(left, available);
      s.paid += use;
      pool.set(key, available - use);
    }
  }
  for (const p of purchases) {
    const s = state[p.id];
    const total = num(p.totalAmount);
    s.paid = round2(s.paid);
    s.balance = round2(Math.max(0, total - s.paid));
    s.status = statusOf(total, s.paid);
  }

  // Per vendor.
  const vendors = new Map<string, VendorBalance>();
  const ensure = (key: string, vendorId: string | null, name: string) => {
    let v = vendors.get(key);
    if (!v) {
      v = { key, vendorId, name, purchased: 0, paid: 0, balance: 0, purchaseCount: 0, unpaidCount: 0, oldestUnpaidDate: null };
      vendors.set(key, v);
    }
    return v;
  };
  for (const p of ordered) {
    const v = ensure(keyOfPurchase(p), p.vendorId || null, p.vendorName);
    v.purchased += num(p.totalAmount);
    v.purchaseCount += 1;
    if (state[p.id].status !== "PAID") {
      v.unpaidCount += 1;
      if (!v.oldestUnpaidDate) v.oldestUnpaidDate = p.purchaseDate;
    }
  }
  for (const pay of payments) {
    const purchase = pay.purchaseId ? byId.get(pay.purchaseId) : undefined;
    const key = purchase ? keyOfPurchase(purchase) : vendorKey(pay.vendorId, pay.vendorName);
    ensure(key, purchase?.vendorId || pay.vendorId || null, purchase?.vendorName || pay.vendorName);
  }
  for (const v of vendors.values()) {
    v.purchased = round2(v.purchased);
    v.paid = round2(paidTo.get(v.key) || 0);
    v.balance = round2(v.purchased - v.paid);
  }

  const list = [...vendors.values()].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  const owed = list.filter((v) => v.balance > 0.005);
  return {
    purchases: state,
    vendors: list,
    totalOwed: round2(owed.reduce((s, v) => s + v.balance, 0)),
    vendorsOwed: owed.length,
  };
}
