import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkPermissionGuardAsync(req, "bills:close");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    // Finishing a bill with money still due is an owner decision: the browser
    // cannot switch that on for other staff.
    const isOwner = actor.role === "SUPER_ADMIN" || actor.role === "ADMIN";
    const safeBody = isOwner
      ? body
      : Object.fromEntries(Object.entries(body || {}).filter(([k]) => k !== "forceClose" && k !== "allowOutstandingClose"));
    const closedBill = await store.closeBill(id, { ...safeBody, actor }, actor);
    return NextResponse.json({ success: true, bill: closedBill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
