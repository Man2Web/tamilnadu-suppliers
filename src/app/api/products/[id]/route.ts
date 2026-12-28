import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { refuseStockChange } from "@/lib/inventory/productStock";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.catalogRead]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const product = await store.getProduct(id);
    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }
    return NextResponse.json(product);
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

export const PUT = withRequestKey(async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkPermissionGuardAsync(req, "products:edit");
  if (denied) return denied;

  try {
    const { id } = await params;
    const body = await req.json();
    const stockRefusal = await refuseStockChange(id, body);
    if (stockRefusal) return stockRefusal;
    // Details only: stock changes go through Stock count / Stock entry so they show in the stock history.
    const actor = await getActorFromRequestAsync(req);
    const product = await store.updateProductDetails(id, body, actor.name || actor.username || null);
    return NextResponse.json(product);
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

export const DELETE = withRequestKey(async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Only an item that was never used can be deleted; the store refuses the rest ("tick Not in use instead").
  const denied = await checkPermissionGuardAsync(req, "products:edit");
  if (denied) return denied;

  try {
    const { id } = await params;
    const deleted = await store.deleteProduct(id);
    if (!deleted) return NextResponse.json({ error: "Product not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
