import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { isImportedBill } from "@/lib/excel/importedBill";

export interface DeliveryAlert {
  kind: "ORDER" | "BILL";
  id: string;
  number: string;
  customerName: string;
  customerPhone?: string | null;
  placeOfSupply?: string | null;
  eventName?: string | null;
  deliveryDate: string;
  deliveryTime?: string | null;
  /** True when the date came from the rental start date because no delivery date was entered. */
  dateFromRentalStart: boolean;
  status: string;
  amount: number;
  /** Pieces still to send (bills) or on the quotation. */
  pieces: number;
  daysAway: number; // negative = overdue, 0 = today
  href: string;
}

/** Goods that have to come back: a bill with pieces still out. */
export interface ReturnDue {
  id: string;
  number: string;
  customerName: string;
  customerPhone?: string | null;
  placeOfSupply?: string | null;
  eventName?: string | null;
  backBy: string;
  /** Pieces still with the customer. */
  piecesOut: number;
  daysAway: number; // negative = late, 0 = today
  href: string;
}

// Only quotations the customer has said OK to are deliveries; quotations still waiting for the
// customer's OK are on the Quotations page and are not counted here.
const OPEN_ORDER_STATUSES = new Set(["ACCEPTED"]);
const FINISHED_BILL_STATUSES = new Set(["CANCELLED", "CLOSED", "SETTLED", "PAID"]);

/** Pieces on the bill (item lines), or null when the bill has no item lines to count. */
function piecesOnBill(lines: Array<{ entryType?: string; productId?: string; quantity?: number }> | null | undefined): number | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  let total = 0;
  for (const l of lines) {
    if (l && l.entryType !== "note" && (l.productId || l.entryType === "product")) total += Math.max(0, Number(l.quantity) || 0);
  }
  return total > 0 ? total : null;
}

/** True while some goods on the bill have not been sent yet. */
function goodsStillToSend(b: { totalDispatched?: number; piecesLeftToSend?: number; documentLines?: any[] | null }): boolean {
  if (b.piecesLeftToSend !== undefined) return b.piecesLeftToSend > 0;
  const sent = Number(b.totalDispatched || 0);
  const pieces = piecesOnBill(b.documentLines);
  return pieces === null ? sent <= 0 : sent < pieces;
}
const MAX_DAYS_AHEAD = 60;

/** Today's date in India (YYYY-MM-DD), whatever time zone the server runs in. */
const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * GET /api/alerts?days=3 lists deliveries that are overdue, due today or due within the next N days:
 *   - quotations the customer has OK'd (status ACCEPTED) that are not billed yet, and
 *   - bills with goods still to send (old bills from Import old records are left out).
 * The delivery date falls back to the rental start date when none was entered.
 * "returns" lists the bills with pieces still out, by the day they must be back.
 * GET /api/alerts?countOnly=1 returns { dueCount, returnsDue } (late + today) for the menu badge.
 */
export async function GET(req: Request) {
  const canOrders = [...ROUTE_PERMISSIONS.quotationRead];
  const canBills = [...ROUTE_PERMISSIONS.billRead];
  const denied = await checkAnyPermissionGuardAsync(req, [...canOrders, ...canBills]);
  if (denied) return denied;
  const actor = await getActorFromRequestAsync(req);
  const can = (perms: string[]) => perms.some((p) => actor.hasPermission(p));

  const params = new URL(req.url).searchParams;
  const countOnly = params.get("countOnly") === "1";
  const daysAhead = Math.min(MAX_DAYS_AHEAD, Math.max(0, Number(params.get("days") ?? 3) || 0));
  const today = todayInIndia();

  try {
    const alerts: DeliveryAlert[] = [];

    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    const [quotations, bills] = await Promise.all([
      can(canOrders) ? store.getQuotations().then((list) => list.filter((q) => scope.has(q.companyId))) : Promise.resolve([]),
      can(canBills) ? store.getBills().then((list) => list.filter((b) => scope.has(b.companyId))) : Promise.resolve([]),
    ]);

    for (const q of quotations) {
      if (!OPEN_ORDER_STATUSES.has(q.status) || q.convertedBillId) continue;
      const date = q.deliveryDate || q.rentalStartDate;
      if (!date) continue;
      const daysAway = daysBetween(today, date);
      if (daysAway > daysAhead) continue;
      alerts.push({
        kind: "ORDER",
        id: q.id,
        number: q.quotationNumber,
        customerName: q.customerName,
        customerPhone: q.customerPhone,
        placeOfSupply: q.placeOfSupply || q.deliveryLocation,
        eventName: q.eventName,
        deliveryDate: date,
        deliveryTime: q.deliveryTime,
        dateFromRentalStart: !q.deliveryDate,
        status: q.status,
        amount: Number(q.grandTotal) || 0,
        pieces: piecesOnBill(q.documentLines as Parameters<typeof piecesOnBill>[0]) || 0,
        daysAway,
        href: `/quotations/${q.id}`,
      });
    }

    for (const b of bills) {
      // Old bills from Import old records are past rentals: never a delivery to make.
      if (FINISHED_BILL_STATUSES.has(b.status) || isImportedBill(b) || !goodsStillToSend(b)) continue;
      const date = b.deliveryDate || b.rentalStartDate;
      if (!date) continue;
      const daysAway = daysBetween(today, date);
      if (daysAway > daysAhead) continue;
      alerts.push({
        kind: "BILL",
        id: b.id,
        number: b.billNumber,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        placeOfSupply: b.placeOfSupply || b.deliveryLocation,
        eventName: b.eventName,
        deliveryDate: date,
        deliveryTime: b.deliveryTime,
        dateFromRentalStart: !b.deliveryDate,
        status: b.status,
        amount: Number(b.grandTotal) || 0,
        pieces: b.piecesLeftToSend ?? piecesOnBill(b.documentLines as Parameters<typeof piecesOnBill>[0]) ?? 0,
        daysAway,
        href: `/bills/${b.id}`,
      });
    }

    const returns: ReturnDue[] = [];
    for (const b of bills) {
      if (b.status === "CANCELLED" || b.status === "CLOSED" || isImportedBill(b)) continue;
      const piecesOut = Number(b.totalDispatched || 0) - Number(b.totalReturnedGood || 0) - Number(b.totalDamaged || 0) - Number(b.totalMissing || 0);
      const backBy = String(b.expectedReturnDate || b.rentalEndDate || "").slice(0, 10);
      if (piecesOut <= 0 || !backBy) continue;
      const daysAway = daysBetween(today, backBy);
      if (daysAway > daysAhead) continue;
      returns.push({
        id: b.id,
        number: b.billNumber,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        placeOfSupply: b.placeOfSupply || b.deliveryLocation,
        eventName: b.eventName,
        backBy,
        piecesOut,
        daysAway,
        href: `/bills/${b.id}#returns`,
      });
    }
    returns.sort((a, b) => a.backBy.localeCompare(b.backBy) || a.number.localeCompare(b.number));

    const dueCount = alerts.filter((a) => a.daysAway <= 0).length;
    const returnsDue = returns.filter((r) => r.daysAway <= 0).length;
    if (countOnly) return NextResponse.json({ dueCount, returnsDue });

    alerts.sort(
      (a, b) =>
        a.deliveryDate.localeCompare(b.deliveryDate) ||
        (a.deliveryTime || "99:99").localeCompare(b.deliveryTime || "99:99") ||
        a.number.localeCompare(b.number)
    );
    return NextResponse.json({ today, daysAhead, dueCount, returnsDue, alerts, returns });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load delivery alerts.") }, { status: 500 });
  }
}
