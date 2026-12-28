import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = withRequestKey(async function DELETE(req: Request, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    await booksStore.deleteVendorPayment(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not delete the payment.") }, { status: 400 });
  }
});
