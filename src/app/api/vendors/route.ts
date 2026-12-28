import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    return NextResponse.json(await modulesStore.getVendors());
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load vendors.") }, { status: 500 });
  }
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const body = await req.json();
    return NextResponse.json(await modulesStore.saveVendor(body), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the vendor.") }, { status: 400 });
  }
});
