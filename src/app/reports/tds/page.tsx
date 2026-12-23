"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import type { TdsReport } from "@/lib/books/reports";
import { financialYearOf, todayInIndia } from "@/lib/books/dashboard";
import { OwnerOnly, fieldCls, secondaryBtn } from "@/components/books/ui";
import {
  Card,
  CompanyPicker,
  Notice,
  ReportsHub,
  dateLabel,
  money,
  reportTitle,
  tdCls,
  thCls,
  useReport,
  useReportCompany,
} from "@/components/reports/ReportParts";

// ============================================================================
// TDS report: tax that company customers cut from their payments, for one
// financial year, with totals per customer, for all companies or one (a TDS
// entry belongs to its bill's company). Match it with Form 26AS.
// ============================================================================

function TdsScreen() {
  const today = todayInIndia();
  const [fy, setFy] = useState<"current" | "previous">("current");
  const { companyId, setCompanyId, companies, apiParam } = useReportCompany();
  const { data, error, loading } = useReport<TdsReport>(`/api/reports/tds?fy=${fy}${apiParam}`);
  const manyCompanies = (companies?.length || 0) > 1;

  return (
    <div className="max-w-[1200px] mx-auto flex flex-col gap-6">
      <ReportsHub />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{reportTitle("TDS report", data?.company)}</h1>
          <p className="mt-1 text-base text-slate-500">
            Tax that company customers cut from their payments{data ? ` · ${data.period.label}` : ""}
            {data && !data.company && manyCompanies ? " · All companies" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full print:hidden">
          <CompanyPicker companies={companies} value={companyId} onChange={setCompanyId} className={`${fieldCls} w-auto h-10 text-sm`} />
          <select aria-label="Financial year" value={fy} onChange={(e) => setFy(e.target.value as "current" | "previous")} className={`${fieldCls} w-auto h-10 text-sm`}>
            <option value="current">This financial year ({financialYearOf(today).label})</option>
            <option value="previous">Last financial year ({financialYearOf(today, "previous").label})</option>
          </select>
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!data}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
        </div>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {loading && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="px-5 py-5">
              <p className="text-sm text-slate-500">TDS held by customers</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{money(data.total)}</p>
              <p className="text-sm text-slate-500">
                {data.rows.length} {data.rows.length === 1 ? "entry" : "entries"} from {data.byCustomer.length}{" "}
                {data.byCustomer.length === 1 ? "customer" : "customers"}
              </p>
            </Card>
            <div className="md:col-span-2">
              <Notice tone="warn">
                Match these with Form 26AS before filing. Your CA claims this TDS in your income tax return.
              </Notice>
            </div>
          </div>

          <Card title="Total per customer">
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-left text-sm min-w-[520px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-y border-slate-200">
                    <th className={thCls}>Customer</th>
                    <th className={`${thCls} text-right`}>Entries</th>
                    <th className={`${thCls} text-right`}>TDS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.byCustomer.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-6 text-center text-slate-500">
                        No TDS in {data.period.label}
                      </td>
                    </tr>
                  ) : (
                    data.byCustomer.map((c) => (
                      <tr key={c.key}>
                        <td className={`${tdCls} text-slate-900`}>{c.customerName}</td>
                        <td className={`${tdCls} text-right tabular-nums`}>{c.count}</td>
                        <td className={`${tdCls} text-right tabular-nums font-medium`}>{money(c.amount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {data.byCustomer.length > 0 && (
                  <tfoot className="border-t border-slate-200 bg-slate-50/60 font-medium">
                    <tr>
                      <td className={tdCls}>Total</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{data.rows.length}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{money(data.total)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>

          <Card title="Every TDS entry">
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-left text-sm min-w-[720px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-y border-slate-200">
                    <th className={thCls}>Date</th>
                    <th className={thCls}>Customer</th>
                    <th className={thCls}>Bill no.</th>
                    {data.manyCompanies && <th className={thCls}>Company</th>}
                    <th className={thCls}>Reference</th>
                    <th className={`${thCls} text-right`}>TDS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={data.manyCompanies ? 6 : 5} className="py-6 text-center text-slate-500">
                        No TDS in {data.period.label}
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((r) => (
                      <tr key={r.id}>
                        <td className={`${tdCls} whitespace-nowrap text-slate-600`}>{dateLabel(r.date)}</td>
                        <td className={`${tdCls} text-slate-900`}>{r.customerName}</td>
                        <td className={`${tdCls} font-medium`}>
                          {r.billId ? (
                            <Link href={`/bills/${r.billId}`} className="text-blue-700 hover:underline">
                              {r.billNumber || "Open bill"}
                            </Link>
                          ) : (
                            "–"
                          )}
                        </td>
                        {data.manyCompanies && <td className={`${tdCls} text-slate-700`}>{r.companyName}</td>}
                        <td className={`${tdCls} text-slate-600`}>{r.reference}</td>
                        <td className={`${tdCls} text-right tabular-nums font-medium`}>{money(r.amount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

export default function TdsReportPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading…</p>}>
        <TdsScreen />
      </Suspense>
    </OwnerOnly>
  );
}
