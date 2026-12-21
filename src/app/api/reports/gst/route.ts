// GST report for one month and one GST company (?companyId=; a company that is not
// registered for GST, or none, shows the first GST company): B2B bills, B2C totals,
// HSN/SAC summary and a GSTR-3B summary. ?format=xlsx downloads it as Excel for the CA.
// Owner and accountant only (Admin or Super Admin), like the other accounts screens.

import { NextRequest, NextResponse } from "next/server";
import store from "@/lib/db/store";
import booksStore from "@/lib/db/booksStore";
import { requireOwnerOrAdmin } from "@/lib/books/guard";
import { friendlyApiError } from "@/lib/db/friendlyError";
import { todayInIndia } from "@/lib/books/dashboard";
import { buildGstReport, isMonthKey } from "@/lib/books/reports";
import { buildGstReportWorkbook, gstReportFileName } from "@/lib/excel/gstReportExcel";
import { pickReportCompany } from "@/lib/books/companies";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { denied } = await requireOwnerOrAdmin(req);
  if (denied) return denied;
  try {
    const params = req.nextUrl.searchParams;
    const asked = params.get("month");
    if (asked && !isMonthKey(asked)) return NextResponse.json({ error: "Choose a month." }, { status: 400 });
    const month = asked || todayInIndia().slice(0, 7);
    const [bills, companies, expenses, payables] = await Promise.all([
      store.getBills(),
      store.getCompanies(),
      booksStore.getExpenses(),
      booksStore.getPayables(),
    ]);
    const picked = pickReportCompany(companies, params.get("companyId"));
    if (picked.error) return NextResponse.json({ error: picked.error }, { status: 400 });
    const report = buildGstReport({ bills, companies, expenses, purchases: payables.purchases, month, companyId: picked.company?.id || null });

    if (params.get("format") === "xlsx") {
      const file = buildGstReportWorkbook(report);
      return new NextResponse(new Uint8Array(file), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${gstReportFileName(report)}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json({ error: friendlyApiError(err, "Could not make the GST report.") }, { status: 500 });
  }
}
