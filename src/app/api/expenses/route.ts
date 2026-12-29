import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { companyScope } from "@/lib/company/current";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { withRequestKey } from "@/lib/idempotency/server";

export async function GET(req: Request) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    return NextResponse.json((await booksStore.getExpenses()).filter((e) => scope.has(e.companyId)), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not load expenses.") }, { status: 500 });
  }
}

export const POST = withRequestKey(async function POST(req: Request) {
  const { actor, denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const expense = await booksStore.createExpense({ ...body, createdBy: actor.name || actor.username || null });
    return NextResponse.json(expense, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the expense.") }, { status: 400 });
  }
});
