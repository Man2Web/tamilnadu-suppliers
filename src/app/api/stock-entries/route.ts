import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.stockEntry]);
  if (denied) return denied;
  try {
    const productId = new URL(req.url).searchParams.get("productId");
    return NextResponse.json(await modulesStore.getStockEntries(productId));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load stock entries.") }, { status: 500 });
  }
}

// POST { productId, entryType: STOCK_IN | STOCK_OUT | REPAIRED | FOUND | SCRAP_DAMAGED | WRITE_OFF_MISSING, quantity, notes }
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.stockEntry]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    const entry = await modulesStore.createStockEntry({ ...body, createdBy: actor.name || null });
    return NextResponse.json(entry, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the stock entry.") }, { status: 400 });
  }
});
