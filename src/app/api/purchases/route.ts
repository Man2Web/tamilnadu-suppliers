import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    return NextResponse.json(await modulesStore.getPurchases());
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load purchases.") }, { status: 500 });
  }
}

// POST records a purchase. Photos are uploaded afterwards to /api/attachments (entityType PURCHASE).
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    // Paying the vendor is recorded only for the owner and admins (same as Payments made).
    if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") delete body.paidNow;
    const purchase = await modulesStore.createPurchase({ ...body, createdBy: actor.name || null });
    return NextResponse.json(purchase, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the purchase.") }, { status: 400 });
  }
});
