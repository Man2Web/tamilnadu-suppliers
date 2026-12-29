import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// Cancels a bill entry (only while no goods are out and no money is received).
// On a finished bill the owner or an admin can delete it instead: it moves to Cancelled bills and its payments are taken back.
export const POST = withRequestKey(async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, ["bills:amend", "bills:close"]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const current = await store.getBill(id);
    // The owner or an admin can delete a bill at any stage; a finished one can only be deleted, not cancelled
    if (current && (body.delete === true || ["CLOSED", "SETTLED", "PAID"].includes(String(current.status)))) {
      if (actor?.role !== "SUPER_ADMIN" && actor?.role !== "ADMIN") {
        return NextResponse.json({ error: "Only the owner or admin can delete a bill." }, { status: 403 });
      }
      const deleted = await store.deleteFinishedBill(id, String(body.reason || ""), actor);
      return NextResponse.json({ success: true, message: `Bill #${deleted.billNumber} deleted.`, bill: deleted });
    }
    const bill = await store.cancelBill(id, String(body.reason || ""), actor);
    return NextResponse.json({ success: true, message: `Bill #${bill.billNumber} cancelled.`, bill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not cancel the bill.") }, { status: 400 });
  }
});
