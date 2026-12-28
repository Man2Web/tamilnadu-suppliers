import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import modulesStore from "@/lib/db/modulesStore";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

type Ctx = { params: Promise<{ id: string }> };

// There is no "make active": every bill is numbered in the financial year of its bill date.
export const DELETE = withRequestKey(async function DELETE(req: Request, { params }: Ctx) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.financialYearManage]);
  if (denied) return denied;
  try {
    const { id } = await params;
    await modulesStore.deleteFinancialYear(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
