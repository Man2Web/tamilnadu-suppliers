import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import store from "@/lib/db/store";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.operationsRead]);
  if (denied) return denied;
  // ?billId= loads one bill's gate passes only (the bill screens use this; the full list gets slow over time)
  const billId = new URL(req.url).searchParams.get("billId");
  const gatePasses = billId ? await store.getGatePassesByBillId(billId) : await store.getGatePasses();
  return NextResponse.json(gatePasses);
}

// Goods go out only from the bill page ("Send goods" → POST /api/bills/[id]/dispatch).
