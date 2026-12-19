import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";

/** Fields only the app sets: the quotation's status, its bill link, and who OK'd or sent it. */
const SYSTEM_FIELDS = new Set(["status", "convertedBillId", "convertedBillNumber", "convertedAt", "acceptedAt", "acceptedBy", "sentAt"]);
const withoutSystemFields = (body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body || {}).filter(([k]) => !SYSTEM_FIELDS.has(k)));

export async function POST(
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
    const isConverted =
      quote.status === "CONVERTED" ||
      Boolean(quote.convertedBillId) ||
      allBills.some((b) => b.sourceQuotationId === quote.id && b.status !== "CANCELLED");

    if (isConverted) {
      return NextResponse.json(
        { error: "Quotation cannot be revised because it has already been converted to a bill." },
        { status: 403 }
      );
    }

    const body = withoutSystemFields(await req.json());
    const updated = await store.reviseQuotation(id, body, actor);
    return NextResponse.json({ success: true, quotation: updated });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
