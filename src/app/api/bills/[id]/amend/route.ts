import { NextResponse } from "next/server";
import store from "@/lib/db/store";
import { checkPermissionGuardAsync, getActorFromRequestAsync } from "@/lib/auth/serverAuth";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await checkPermissionGuardAsync(req, "bills:amend");
  if (denied) return denied;

  try {
    const actor = await getActorFromRequestAsync(req);
    const { id } = await params;
    const body = await req.json();
    // preview: true works out the extra days rent and the new total without saving anything
    const updatedBill = await store.amendBill(id, body, actor);
    if (body?.preview) {
      const { amendPreview, ...bill } = updatedBill;
      return NextResponse.json({ success: true, preview: { ...amendPreview, newGrandTotal: bill.grandTotal, newBalanceDue: bill.balanceDue } });
    }
    return NextResponse.json({ success: true, bill: updatedBill });
  } catch (err: any) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
