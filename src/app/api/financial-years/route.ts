import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearRead]);
  if (denied) return denied;
  try {
    return NextResponse.json(await modulesStore.getFinancialYears());
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load financial years.") }, { status: 500 });
  }
}

export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    // Only these fields: there is no "active" year (bills are numbered in the year of their bill date).
    const fy = await modulesStore.createFinancialYear({ label: body?.label, startDate: body?.startDate, endDate: body?.endDate });
    return NextResponse.json(fy, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not create the financial year.") }, { status: 400 });
  }
});
