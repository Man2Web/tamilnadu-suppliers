import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// GET ?customerId=... returns one customer's special rates (used to pre-fill quotation/bill prices).
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerRateRead]);
  if (denied) return denied;
  try {
    const customerId = new URL(req.url).searchParams.get("customerId");
    return NextResponse.json(await modulesStore.getCustomerRates(customerId));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load customer rates.") }, { status: 500 });
  }
}

// POST adds or updates the rate of one product for one customer.
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.customerRateManage]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    const rate = await modulesStore.saveCustomerRate({ ...body, createdBy: actor.name || null });
    return NextResponse.json(rate, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the rate.") }, { status: 400 });
  }
});
