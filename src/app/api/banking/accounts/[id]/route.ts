import { NextRequest, NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { statementFor } from "@/lib/books/banking";
import { todayInIndia } from "@/lib/books/dashboard";
import { withRequestKey } from "@/lib/idempotency/server";

type Ctx = { params: Promise<{ id: string }> };
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

// Statement (cash book / bank book) for one account: ?from=YYYY-MM-DD&to=YYYY-MM-DD, default this month.
export async function GET(req: NextRequest, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const { accounts, lines } = await booksStore.getBankingData();
    const account = accounts.find((a) => a.id === id);
    if (!account) return NextResponse.json({ error: "That account was not found." }, { status: 404 });
    const today = todayInIndia();
    const qFrom = req.nextUrl.searchParams.get("from");
    const qTo = req.nextUrl.searchParams.get("to");
    let from = isDate(qFrom) ? qFrom : `${today.slice(0, 7)}-01`;
    let to = isDate(qTo) ? qTo : today;
    if (from > to) [from, to] = [to, from];
    return NextResponse.json(
      { today, accounts: accounts.map((a) => ({ id: a.id, name: a.name, isActive: a.isActive })), statement: statementFor(account, lines, from, to) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load the account.") }, { status: 500 });
  }
}

export const PUT = withRequestKey(async function PUT(req: NextRequest, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    return NextResponse.json(await booksStore.saveMoneyAccount(body, id));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the account.") }, { status: 400 });
  }
});

export const DELETE = withRequestKey(async function DELETE(req: NextRequest, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    return NextResponse.json(await booksStore.removeMoneyAccount(id));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not remove the account.") }, { status: 400 });
  }
});
