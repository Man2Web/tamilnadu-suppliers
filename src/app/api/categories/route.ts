import { NextResponse } from "next/server";
import { checkAnyPermissionGuardAsync } from "@/lib/auth/serverAuth";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { addCategory, listCategories, renameCategory } from "@/lib/inventory/categories";
import { withRequestKey } from "@/lib/idempotency/server";

/** GET: every product category with how many items it has (always includes "General"). */
export async function GET(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.catalogRead, ...ROUTE_PERMISSIONS.stockEntry]);
  if (denied) return denied;
  try {
    return NextResponse.json(await listCategories());
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the categories.") }, { status: 500 });
  }
}

/** POST { name }: adds a category. */
export const POST = withRequestKey(async function POST(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.categoryManage]);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    return NextResponse.json(await addCategory(body?.name), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});

/** PATCH { from, to }: renames a category; every item in it moves to the new name. */
export const PATCH = withRequestKey(async function PATCH(req: Request) {
  const denied = await checkAnyPermissionGuardAsync(req, [...ROUTE_PERMISSIONS.categoryManage]);
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    return NextResponse.json(await renameCategory(body?.from, body?.to));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
