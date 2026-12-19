import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";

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

export async function PUT(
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

    const allBills = await store.getBills();
    const openBill = allBills.find((b) => b.sourceQuotationId === quote.id && b.status !== "CANCELLED");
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

    if (details.action === "revise") {
      const revised = await store.reviseQuotation(id, details, actor);
      return NextResponse.json({ success: true, quotation: revised });
    }

    const updated = await store.updateQuotation(id, details as Parameters<typeof store.updateQuotation>[1], actor);
    return NextResponse.json({ success: true, quotation: updated });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return PUT(req, context);
}
