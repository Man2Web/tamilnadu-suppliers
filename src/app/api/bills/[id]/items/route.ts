import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { SentItemsError } from "@/lib/billEdit";
import { withRequestKey } from "@/lib/idempotency/server";

const textOrLeftOut = (v: unknown) => (typeof v === "string" ? v : v === null ? "" : undefined);

/**
 * "Edit bill" on the bill page: the bill as it should be afterwards, so sending the same save twice changes nothing
 * the second time (every line has an id, a new line brings its own).
 * Each line: id, productId (another item than now = swapped), sizeSpec, deliveryLocation, notes, quantity, unitPrice, days;
 * or { id, entryType: "note", text }. A field left out stays as it is. Lines left out are removed.
 * fullList: the list has the note lines too and its order is saved.
 * dates (optional): { billDate, fromDate (the Date), extraDays }.
 * putSentBack: the person said yes to putting pieces that were sent back in stock. Without it the answer is 409 with
 * code "SENT_ITEMS" and the list of those pieces, and nothing is saved.
 * companyId (optional) moves the bill to another company: its GST and its bill number follow that company.
 * supplyState (optional): the state of the place; another state than the company's means IGST.
 * parties (optional): Billed to and Shipped to (customerName, customerPhone, customerAddress, customerGstin, shipToName,
 * shipToAddress), saved in the same step as the items.
 * A finished bill can be edited by the owner or admin only.
 */
export const POST = withRequestKey(async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkPermissionGuardAsync(req, "bills:amend");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const lines = Array.isArray(body?.lines)
      ? body.lines.map((l: any) => ({
          id: typeof l?.id === "string" ? l.id : undefined,
          entryType: l?.entryType === "note" ? ("note" as const) : undefined,
          text: typeof l?.text === "string" ? l.text : undefined,
          productId: typeof l?.productId === "string" && l.productId ? l.productId : undefined,
          sizeSpec: textOrLeftOut(l?.sizeSpec),
          deliveryLocation: textOrLeftOut(l?.deliveryLocation),
          notes: textOrLeftOut(l?.notes),
          quantity: l?.quantity,
          unitPrice: l?.unitPrice,
          days: l?.days,
        }))
      : null;
    if (lines && lines.length > 500) return NextResponse.json({ error: "That is too many lines for one bill." }, { status: 400 });
    if (!lines) return NextResponse.json({ error: "No items were sent. Press Edit bill again." }, { status: 400 });
    const c = body?.charges && typeof body.charges === "object" ? body.charges : null;
    const charges = c
      ? {
          transportCharges: c.transportCharges,
          loadingCharges: c.loadingCharges,
          laborCharges: c.laborCharges,
          discountAmount: c.discountAmount,
          extraCharges: Array.isArray(c.extraCharges)
            ? c.extraCharges.slice(0, 50).map((x: any) => ({ id: typeof x?.id === "string" ? x.id : undefined, label: String(x?.label ?? ""), amount: x?.amount }))
            : undefined,
        }
      : undefined;
    const allowFinished = actor.role === "SUPER_ADMIN" || actor.role === "ADMIN";
    const companyId = typeof body?.companyId === "string" && body.companyId ? body.companyId : undefined;
    const supplyState = typeof body?.supplyState === "string" && body.supplyState.trim() ? body.supplyState.trim().slice(0, 60) : undefined;
    const d = body?.dates && typeof body.dates === "object" ? body.dates : null;
    const dates = d
      ? {
          billDate: typeof d.billDate === "string" ? d.billDate : undefined,
          fromDate: typeof d.fromDate === "string" ? d.fromDate : undefined,
          toDate: typeof d.toDate === "string" ? d.toDate : undefined,
          extraDays: d.extraDays,
        }
      : undefined;
    const p = body?.parties && typeof body.parties === "object" ? body.parties : null;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const parties = p
      ? {
          customerName: str(p.customerName),
          customerPhone: str(p.customerPhone),
          customerAddress: str(p.customerAddress),
          customerGstin: str(p.customerGstin),
          shipToName: str(p.shipToName),
          shipToAddress: str(p.shipToAddress),
          ...(typeof p.customerId === "string" && p.customerId ? { customerId: p.customerId } : {}),
        }
      : undefined;
    const e = body?.event && typeof body.event === "object" ? body.event : null;
    const eventText = (v: unknown) => (typeof v === "string" ? v : undefined);
    const event = e
      ? { place: eventText(e.place), eventName: eventText(e.eventName), deliveryDate: eventText(e.deliveryDate), deliveryTime: eventText(e.deliveryTime) }
      : undefined;
    const bill = await store.changeBillItems(
      id,
      { lines, fullList: body?.fullList === true, dates, footNotes: typeof body?.footNotes === "string" ? body.footNotes : undefined, footTerms: typeof body?.footTerms === "string" ? body.footTerms : undefined, billNumber: typeof body?.billNumber === "string" ? body.billNumber : undefined, putSentBack: body?.putSentBack === true, charges, companyId, supplyState, parties, event, allowFinished },
      actor
    );
    return NextResponse.json({ success: true, bill });
  } catch (err: any) {
    if (err instanceof SentItemsError) {
      return NextResponse.json({ error: err.message, code: err.code, sentItems: err.sentItems }, { status: 409 });
    }
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
