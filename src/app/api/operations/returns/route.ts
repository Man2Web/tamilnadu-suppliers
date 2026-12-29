import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.operationsRead]);
  if (denied) return denied;
  const { scope, refused } = await companyScope(req);
  if (refused) return refused;
  return NextResponse.json((await store.getReturns()).filter((r) => scope.has(r.companyId)));
}

// Returned goods are saved only from the bill page or Make bill ("Goods coming back" → POST /api/bills/[id]/returns).
