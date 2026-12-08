import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkAnyPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";

// Cancels a bill entry (only while no goods are out and no money is received).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkAnyPermissionGuardAsync(req, ["bills:amend", "bills:close"]);
  if (denied) return denied;
  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const bill = await store.cancelBill(id, String(body.reason || ""), actor);
    return NextResponse.json({ success: true, message: `Bill #${bill.billNumber} cancelled.`, bill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not cancel the bill.") }, { status: 400 });
  }
}
