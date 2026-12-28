import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export const POST = withRequestKey(async function POST(req: Request) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    return NextResponse.json(await booksStore.saveMoneyAccount(body), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the account.") }, { status: 400 });
  }
});
