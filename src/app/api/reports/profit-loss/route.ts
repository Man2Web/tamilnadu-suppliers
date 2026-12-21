// Profit and loss for a financial year (?fy=current|previous, default this one)
// or one month (?month=2026-12), for all companies or one (?companyId=).
// Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildProfitLoss, financialYearPeriod, isMonthKey, monthPeriod } from "@/lib/books/reports";
import { pickReportCompany } from "@/lib/books/companies";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const params = req.nextUrl.searchParams;
    const month = params.get("month");
    if (month && !isMonthKey(month)) return NextResponse.json({ error: "Choose a month." }, { status: 400 });
    const period = month ? monthPeriod(month) : financialYearPeriod(todayInIndia(), params.get("fy") === "previous" ? "previous" : "current");
    const companies = await store.getCompanies();
    const picked = pickReportCompany(companies, params.get("companyId"));
    if (picked.error) return NextResponse.json({ error: picked.error }, { status: 400 });
    const [bills, expenses, payables] = await Promise.all([store.getBills(), booksStore.getExpenses(), booksStore.getPayables()]);
    const report = buildProfitLoss({
      bills,
      expenses,
      purchases: payables.purchases,
      period,
      companies,
      companyId: picked.company?.id || null,
    });
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not make the profit and loss report.") }, { status: 500 });
  }
}
