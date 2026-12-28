import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = withRequestKey(async function PUT(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    // A new name also goes on the vendor's old purchases and payments (not the GSTIN)
    const actor = await getActorFromRequestAsync(req);
    return NextResponse.json(await modulesStore.saveVendor(body, id, { name: actor.name || actor.username || null, role: actor.role }));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the vendor.") }, { status: 400 });
  }
});

export const DELETE = withRequestKey(async function DELETE(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    return NextResponse.json(await modulesStore.deleteVendor(id));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
