// Owner's Home dashboard figures: billed, received and spent by month, money to
// collect, money owed to vendors, deposits held, top customers owing, latest payments.
// Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import { companyScope } from "@/lib/company/current";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { buildBooksDashboard } from "@/lib/books/dashboard";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;

  try {
    const fy = req.nextUrl.searchParams.get("fy") === "previous" ? "previous" : "current";
    const { scope, refused } = await companyScope(req);
    if (refused) return refused;
    const [bills, payments, expenses, payables, banking] = await Promise.all([
      store.getBills(),
      store.getPayments(),
      booksStore.getExpenses(),
      booksStore.getPayables(),
      booksStore.getBankingData(),
    ]);
    // Bills, payments and expenses are of the chosen company. Vendors, cash and bank are one for all companies: what is
    // owed to them is for all, and a payment to a vendor counts as spent by the company of its purchase.
    const purchaseCompany = new Map(payables.purchases.map((p) => [p.id, p.companyId]));
    const data = buildBooksDashboard(bills.filter((b) => scope.has(b.companyId)), payments.filter((p) => scope.has(p.companyId)), { financialYear: fy }, {
      expenses: expenses.filter((e) => scope.has(e.companyId)),
      vendorPayments: payables.payments,
      vendorSpent: payables.payments.filter((p) => scope.has(p.purchaseId ? purchaseCompany.get(p.purchaseId) : null)),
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
