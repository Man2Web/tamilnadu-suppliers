import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { getActorFromRequestAsync, checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

/** Fields only the app sets: the quotation's status, its bill link, and who OK'd or sent it. */
const SYSTEM_FIELDS = new Set(["status", "convertedBillId", "convertedBillNumber", "convertedAt", "acceptedAt", "acceptedBy", "sentAt"]);
const withoutSystemFields = (body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body || {}).filter(([k]) => !SYSTEM_FIELDS.has(k)));

export const POST = withRequestKey(async function POST(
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

    const isConverted =
      quote.status === "CONVERTED" ||
      Boolean(quote.convertedBillId) ||
      Boolean(await store.getOpenBillForQuotation(quote.id));

    if (isConverted) {
      return NextResponse.json(
        { error: "A bill is already made from this quotation, so it cannot be changed. Make changes on the bill." },
        { status: 403 }
      );
    }

    const body = withoutSystemFields(await req.json());
    const updated = await store.reviseQuotation(id, body, actor);
    return NextResponse.json({ success: true, quotation: updated });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
