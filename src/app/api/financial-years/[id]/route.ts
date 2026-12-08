import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";

type Ctx = { params: Promise<{ id: string }> };

// PATCH { action: "activate" } makes this the financial year new bills are numbered in.
export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    if (body.action !== "activate") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    return NextResponse.json(await modulesStore.activateFinancialYear(id));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    await modulesStore.deleteFinancialYear(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
}
