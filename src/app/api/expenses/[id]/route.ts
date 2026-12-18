import { NextResponse } from "next/server";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json();
    return NextResponse.json(await booksStore.updateExpense(id, body));
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not save the expense.") }, { status: 400 });
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const { id } = await params;
    await booksStore.deleteExpense(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not delete the expense.") }, { status: 400 });
  }
}
