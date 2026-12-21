// Balance sheet as on a date (?date=2026-12-21, default today): what the business
// has, what it owes, and the owner's money (the difference). Cash and bank come from
// the same books as the Cash and bank page. Owner and accountant only (Admin or Super Admin).
// It is always for all companies together: cash and bank are shared, and payments made to
// vendors are not kept per company. ?companyId= is only checked and echoed, so the screen can say so.

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildBalanceSheet, isDateKey } from "@/lib/books/reports";
import { companyLabel, pickReportCompany } from "@/lib/books/companies";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const today = todayInIndia();
    const asked = req.nextUrl.searchParams.get("date");
    if (asked && !isDateKey(asked)) return NextResponse.json({ error: "Choose a date." }, { status: 400 });
    if (asked && asked > today) return NextResponse.json({ error: "Choose today or an earlier date." }, { status: 400 });
    const asOn = asked || today;
    const picked = pickReportCompany(await store.getCompanies(), req.nextUrl.searchParams.get("companyId"));
    if (picked.error) return NextResponse.json({ error: picked.error }, { status: 400 });
    const [bills, customer, expenses, payables, banking] = await Promise.all([
      store.getBills(),
      booksStore.getCustomerPayments(),
      booksStore.getExpenses(),
      booksStore.getPayables(),
      booksStore.getBankingData(),
    ]);
    const report = buildBalanceSheet({
      asOn,
      bills,
      payments: customer.payments,
      purchases: payables.purchases,
      vendorPayments: payables.payments,
      expenses,
      accounts: banking.accounts,
      lines: banking.lines,
    });
    report.company = picked.company ? { id: picked.company.id, name: companyLabel(picked.company) } : null;
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not make the balance sheet.") }, { status: 500 });
  }
}
