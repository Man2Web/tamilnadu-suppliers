// Owner's Home dashboard figures: billed, received and spent by month, money to
// collect, money owed to vendors, deposits held, top customers owing, latest payments.
// Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { buildBooksDashboard } from "@/lib/books/dashboard";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;

  try {
    const fy = req.nextUrl.searchParams.get("fy") === "previous" ? "previous" : "current";
    const [bills, payments, expenses, payables, banking] = await Promise.all([
      store.getBills(),
      store.getPayments(),
      booksStore.getExpenses(),
      booksStore.getPayables(),
      booksStore.getBankingData(),
    ]);
    const data = buildBooksDashboard(bills, payments, { financialYear: fy }, {
      expenses,
      vendorPayments: payables.payments,
      purchases: payables.purchases,
      moneyAccounts: banking.accounts,
      ledger: banking.lines,
    });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Books dashboard error:", error);
    return NextResponse.json({ error: "Could not load the figures. Please try again." }, { status: 500 });
  }
}
