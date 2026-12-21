// TDS report for a financial year (?fy=current|previous, default this one): every
// TDS a customer cut, with totals per customer. Owner and accountant only (Admin or Super Admin).

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildTdsReport, financialYearPeriod } from "@/lib/books/reports";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const choice = req.nextUrl.searchParams.get("fy") === "previous" ? "previous" : "current";
    const period = financialYearPeriod(todayInIndia(), choice);
    const [customer, companies] = await Promise.all([booksStore.getCustomerPayments(), store.getCompanies()]);
    const report = buildTdsReport({ payments: customer.payments, period, billNumbers: customer.billNumbers, companies });
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not make the TDS report.") }, { status: 500 });
  }
}
