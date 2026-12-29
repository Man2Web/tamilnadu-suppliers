import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import store from "@/lib/db/store";

/** The number a new bill or quotation would get now: ?kind=bill|quotation&companyId=...&date=2026-12-29. Only looked at, not used up. */
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.billCreate, "quotations:create"]);
  if (denied) return denied;
  try {
    const q = new URL(req.url).searchParams;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(q.get("date") || "") ? q.get("date")! : undefined;
    const number = await store.getNextDocumentNumber(q.get("companyId") || "", q.get("kind") === "quotation" ? "QUOTATION" : "INVOICE", date, true);
    return NextResponse.json({ number }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not look up the next number.") }, { status: 400 });
  }
}
