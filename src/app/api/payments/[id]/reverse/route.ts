// Take back a customer payment that was typed wrongly (owner/admin only).
// The payment stays on record, marked "taken back", and the bill is worked out again.
import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { actor, denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const payment = await store.reversePayment(id, String(body?.reason || ""), actor);
    return NextResponse.json({ success: true, payment });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err) }, { status: 400 });
  }
});
