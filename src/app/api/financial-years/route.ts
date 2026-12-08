import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";

export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearRead]);
  if (denied) return denied;
  try {
    return NextResponse.json(await modulesStore.getFinancialYears());
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load financial years.") }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const body = await req.json();
    const fy = await modulesStore.createFinancialYear(body);
    return NextResponse.json(fy, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not create the financial year.") }, { status: 400 });
  }
}

// PATCH { action: "deactivate-all" } switches bill numbering back to the company's running number.
export async function PATCH(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action !== "deactivate-all") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    await modulesStore.deactivateFinancialYears();
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
