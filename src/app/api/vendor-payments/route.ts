import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// GET returns the payments made plus what we owe each vendor and each purchase's paid state.
export async function GET(req: Request) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    return NextResponse.json(await booksStore.getPayables(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load payments made.") }, { status: 500 });
  }
}

export const POST = withRequestKey(async function POST(req: Request) {
  const { actor, denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const payment = await booksStore.createVendorPayment({ ...body, createdBy: actor.name || actor.username || null });
    return NextResponse.json(payment, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the payment.") }, { status: 400 });
  }
});
