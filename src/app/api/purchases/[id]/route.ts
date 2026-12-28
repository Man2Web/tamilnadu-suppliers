import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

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

// PUT corrects the vendor, vendor bill no., company, date and notes (items and amounts are not changed).
export const PUT = withRequestKey(async function PUT(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    const purchase = await modulesStore.updatePurchaseDetails(id, {
      vendorId: body.vendorId,
      vendorName: body.vendorName,
      vendorGstin: body.vendorGstin,
      vendorInvoiceNumber: body.vendorInvoiceNumber,
      purchaseDate: body.purchaseDate,
      notes: body.notes,
      companyId: body.companyId,
    });
    return NextResponse.json(purchase);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the purchase.") }, { status: 400 });
  }
});

// POST { action: "add-to-stock" | "undo-stock" }: add a purchase to stock later, or take it back out of stock.
export const POST = withRequestKey(async function POST(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json().catch(() => ({}));
    const by = actor.name || null;
    if (body.action === "add-to-stock") return NextResponse.json(await modulesStore.addPurchaseToStock(id, by));
    if (body.action === "undo-stock") return NextResponse.json(await modulesStore.undoPurchaseStock(id, by));
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not change the stock for this purchase.") }, { status: 400 });
  }
});

export const DELETE = withRequestKey(async function DELETE(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    await modulesStore.deletePurchase(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
