import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { companyScope, ewayBillsOf } from "@/lib/company/current";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.ewayRead]);
  if (denied) return denied;
  try {
    const billId = new URL(req.url).searchParams.get("billId");
    if (billId) return NextResponse.json(await modulesStore.getEwayBills(billId));
    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    return NextResponse.json(await ewayBillsOf(scope));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load e-way bills.") }, { status: 500 });
  }
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.ewayManage]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const body = await req.json();
    return NextResponse.json(await modulesStore.saveEwayBill(body, undefined, actor.name || null), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the e-way bill.") }, { status: 400 });
  }
});
