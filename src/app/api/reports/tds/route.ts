// TDS report for a financial year (?fy=current|previous, default this one): every
// TDS a customer cut, with totals per customer, for all companies or one (?companyId=).
// Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildTdsReport, financialYearPeriod } from "@/lib/books/reports";
import { pickReportCompany } from "@/lib/books/companies";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const params = req.nextUrl.searchParams;
    const choice = params.get("fy") === "previous" ? "previous" : "current";
    const period = financialYearPeriod(todayInIndia(), choice);
    const companies = await store.getCompanies();
    const picked = pickReportCompany(companies, params.get("companyId"));
    if (picked.error) return NextResponse.json({ error: picked.error }, { status: 400 });
    const customer = await booksStore.getCustomerPayments();
    const report = buildTdsReport({
      payments: customer.payments,
      period,
      billNumbers: customer.billNumbers,
      billCompanies: customer.billCompanies,
      companies,
      companyId: picked.company?.id || null,
    });
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not make the TDS report.") }, { status: 500 });
  }
}
