import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

// Move money between accounts, or record owner / other money in and out.
export const POST = withRequestKey(async function POST(req: Request) {
  const { actor, denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const entry = await booksStore.createMoneyEntry({ ...body, createdBy: actor.name || actor.username || null });
    return NextResponse.json(entry, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the entry.") }, { status: 400 });
  }
});
