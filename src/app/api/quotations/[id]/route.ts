import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { phoneDigits } from "@/lib/utils/phone";
import { withRequestKey } from "@/lib/idempotency/server";

/** Fields only the app sets: the quotation's status, its bill link, and who OK'd or sent it. */
const SYSTEM_FIELDS = new Set(["status", "convertedBillId", "convertedBillNumber", "convertedAt", "acceptedAt", "acceptedBy", "sentAt"]);
const withoutSystemFields = (body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body || {}).filter(([k]) => !SYSTEM_FIELDS.has(k)));

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.quotationRead]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const quote = await store.getQuotation(id);
    if (!quote) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });
    return NextResponse.json(quote);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

export const PUT = withRequestKey(async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.quotationEdit]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const quote = await store.getQuotation(id);
    if (!quote) return NextResponse.json({ error: "Quotation not found" }, { status: 404 });

    const openBill = await store.getOpenBillForQuotation(quote.id);
    const isConverted = quote.status === "CONVERTED" || Boolean(quote.convertedBillId) || Boolean(openBill);

    const body = await req.json();

    // Quotation and bill are kept apart: once a bill is made, the quotation is locked.
    if (isConverted) {
      const billNo = quote.convertedBillNumber || openBill?.billNumber;
      return NextResponse.json(
        { error: `A bill${billNo ? ` (${billNo})` : ""} is already made from this quotation, so it cannot be changed. Make changes on the bill.` },
        { status: 403 }
      );
    }

    // Customer OK'd / said no / sent / back to waiting / cancelled: checked in one place.
    if (body.status && Object.keys(body).length === 1) {
      const updated = await store.setQuotationStatus(id, body.status, actor);
      return NextResponse.json({ success: true, quotation: updated });
    }

    // Saving the quotation's details never changes its status or bill link.
    const details = withoutSystemFields(body);

    // Only the customer name is needed. The phone may be empty, but a newly typed phone must be a real
    // 10-digit number (a phone saved earlier is left as it is).
    if (details.customerName !== undefined && !String(details.customerName ?? "").trim()) {
      return NextResponse.json({ error: "Type the customer name." }, { status: 400 });
    }
    if (details.customerPhone !== undefined) {
      const typed = String(details.customerPhone ?? "").trim();
      details.customerPhone = typed;
      if (typed && phoneDigits(typed) !== phoneDigits(quote.customerPhone) && phoneDigits(typed).length !== 10) {
        return NextResponse.json({ error: "Type a 10-digit phone number, or leave the phone empty." }, { status: 400 });
      }
    }

    if (details.action === "revise") {
      const revised = await store.reviseQuotation(id, details, actor);
      return NextResponse.json({ success: true, quotation: revised });
    }

    const updated = await store.updateQuotation(id, details as Parameters<typeof store.updateQuotation>[1], actor);
    return NextResponse.json({ success: true, quotation: updated });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

export const PATCH = withRequestKey(async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return PUT(req, context);
});
