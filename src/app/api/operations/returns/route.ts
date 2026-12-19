import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import store from "@/lib/db/store";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.operationsRead]);
  if (denied) return denied;
  const returns = await store.getReturns();
  return NextResponse.json(returns);
}

// Returned goods are saved only from the bill page or Make bill ("Goods coming back" → POST /api/bills/[id]/returns).
