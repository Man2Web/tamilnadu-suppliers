import { NextResponse } from "next/server";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync } from "@/lib/auth/serverAuth";

export async function GET(req: Request) {
  const denied = await checkPermissionGuardAsync(req, "payments:record");
  // Also allowed if has bills:view
  if (denied && (await checkPermissionGuardAsync(req, "bills:view"))) {
    return denied;
  }
  const { scope, refused } = await companyScope(req);
  if (refused) return refused;
  return NextResponse.json((await store.getPayments()).filter((p) => scope.has(p.companyId)));
}

// Money is taken only on a bill: open the bill, Payments → Take payment (POST /api/bills/[id]/payments).
