import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.operationsRead]);
  if (denied) return denied;
  // ?billId= loads one bill's delivery challans only (the bill screens use this; the full list gets slow over time)
  const billId = new URL(req.url).searchParams.get("billId");
  if (billId) return NextResponse.json(await store.getGatePassesByBillId(billId));
  const { scope, refused } = await companyScope(req);
  if (refused) return refused;
  return NextResponse.json((await store.getGatePasses()).filter((g) => scope.has(g.companyId)));
}

// Goods go out only from the bill page ("Send goods" → POST /api/bills/[id]/dispatch).
