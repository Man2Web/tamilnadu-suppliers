import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const purchase = await modulesStore.getPurchase(id);
    if (!purchase) return NextResponse.json({ error: "Purchase not found." }, { status: 404 });
    return NextResponse.json(purchase);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    await modulesStore.deletePurchase(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
