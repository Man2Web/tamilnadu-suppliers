import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// POST { counts: [{ productId, counted }] } — Stock count page: good pieces counted in the godown
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.stockEntry]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    const result = await modulesStore.saveStockCount({ counts: body?.counts, createdBy: actor.name || null });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the stock count.") }, { status: 400 });
  }
});
