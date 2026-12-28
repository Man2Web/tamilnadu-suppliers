"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { Download, Printer } from "lucide-react";
import type { GstAmounts, GstReport } from "@/lib/books/reports";
import { OwnerOnly, fieldCls, primaryBtn, secondaryBtn } from "@/components/books/ui";
import {
  Card,
  CompanyPicker,
  MoneyRow,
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
// GST report for one month: what to pay the government (GSTR-3B), bills with
// a customer GSTIN (B2B), bills without (B2C), and the HSN/SAC summary.
// "Download for CA" gives the same figures as an Excel file.
// GST is filed per GSTIN, so there is no "All companies" here: the company
// chosen on the other reports (?companyId=) is used when it is registered for
// GST, otherwise the first GST company.
// ============================================================================

const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
const pct = (n: number) => `${Number(n.toFixed(2))}%`;

function TaxCells({ a }: { a: GstAmounts }) {
  return (
    <>
      <td data-label="Value before GST" className={`${tdCls} text-right tabular-nums`}>{money(a.taxable)}</td>
      <td data-label="CGST" className={`${tdCls} text-right tabular-nums`}>{a.cgst ? money(a.cgst) : "–"}</td>
      <td data-label="SGST" className={`${tdCls} text-right tabular-nums`}>{a.sgst ? money(a.sgst) : "–"}</td>
      <td data-label="IGST" className={`${tdCls} text-right tabular-nums`}>{a.igst ? money(a.igst) : "–"}</td>
    </>
  );
}

const taxHeads = (
  <>
    <th className={`${thCls} text-right`}>Value before GST</th>
    <th className={`${thCls} text-right`}>CGST</th>
    <th className={`${thCls} text-right`}>SGST</th>
    <th className={`${thCls} text-right`}>IGST</th>
  </>
);

function GstScreen() {
  const [month, setMonth] = useState(thisMonth());
  const { companyId, setCompanyId, companies, chosen, apiParam } = useReportCompany();
  const query = `month=${month}${apiParam}`;
  const { data, error, loading } = useReport<GstReport>(`/api/reports/gst?${query}`);
  const s = data?.summary;
  // The company chosen on the other reports is not registered for GST: say which company is shown instead.
  const notGst = !!data?.company && !!companyId && data.company.id !== companyId && !!chosen;

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
      <ReportsHub />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{reportTitle("GST report", data?.company)}</h1>
          <p className="mt-1 text-base text-slate-500">
            {data?.company ? `GSTIN ${data.company.gstin || "not added"} · ${data.month.label}` : "Sales and GST for one month, ready for your CA"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <label className="flex items-center gap-2 text-sm text-slate-600">
            Month
            <input
              type="month"
              value={month}
              max={thisMonth()}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
              className={`${fieldCls} sm:w-auto! h-10 text-sm`}
            />
          </label>
          <CompanyPicker
            companies={companies ? companies.filter((c) => c.gst) : null}
            value={data?.company?.id || ""}
            onChange={setCompanyId}
            allowAll={false}
            className={`${fieldCls} sm:w-auto! h-10 text-sm`}
          />
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!data}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
          {data?.company ? (
            <a href={`/api/reports/gst?${query}&format=xlsx`} className={primaryBtn}>
              <Download className="w-4 h-4" strokeWidth={1.75} />
              Download for CA (Excel)
            </a>
          ) : (
            <button type="button" className={primaryBtn} disabled>
              <Download className="w-4 h-4" strokeWidth={1.75} />
              Download for CA (Excel)
            </button>
          )}
        </div>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {loading && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {notGst && data?.company && (
        <Notice>
          {chosen?.name} is not registered for GST, so it has no GST report. Showing {data.company.name}.
        </Notice>
      )}

      {data && !data.company && (
        <Notice>No company is registered for GST, so there is no GST report. Bills of non-GST companies have no GST.</Notice>
      )}

      {data?.company && s && (
        <>
          {data.sacMissing && (
            <Notice tone="warn">
              Add the SAC code in Companies. The HSN/SAC summary needs it.{" "}
              <Link href={`/companies/${data.company.id}/edit`} className="text-blue-700 underline print:hidden">
                Open the company
              </Link>
            </Notice>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card title="GSTR-3B summary" meta="What to pay the government for this month" className="lg:col-span-2 pb-3">
              <div className="px-5 mt-2">
                <MoneyRow
                  label="GST collected on sales"
                  note={`CGST ${money(s.collected.cgst)} · SGST ${money(s.collected.sgst)} · IGST ${money(s.collected.igst)}`}
                  amount={s.collected.tax}
                />
                <MoneyRow
                  label="GST paid on purchases and expenses"
                  note="Input credit. Only bills saved with the vendor's GSTIN count."
                  amount={s.inputCredit}
                  minus
                />
                <MoneyRow label="GST already paid to government this month" note="Expenses saved as “GST paid to government”" amount={s.paidToGovernment} minus />
                {s.toPay > 0 || s.extraCredit === 0 ? (
                  <MoneyRow label="GST to pay" amount={s.toPay} strong tone={s.toPay > 0 ? "warn" : undefined} />
                ) : (
                  <MoneyRow label="Nothing to pay. Extra credit carried to next month" amount={s.extraCredit} strong tone="good" />
                )}
              </div>
            </Card>

            <Card className="px-5 py-5 flex flex-col gap-3">
              <div>
                <p className="text-sm text-slate-500">Sales before GST</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{money(data.hsnTotals.taxable)}</p>
                <p className="text-sm text-slate-500">
                  {data.hsnTotals.billCount} {data.hsnTotals.billCount === 1 ? "bill" : "bills"} in {data.month.label}
                </p>
              </div>
              <div className="pt-3 border-t border-slate-100">
                <p className="text-sm text-slate-500">Damage charges (no GST added – ask your CA)</p>
                <p className="mt-1 text-lg font-medium text-slate-900 tabular-nums">{money(data.damage.total)}</p>
                <p className="text-sm text-slate-500">
                  {data.damage.billCount === 0 ? "None this month" : `On ${data.damage.billCount} ${data.damage.billCount === 1 ? "bill" : "bills"}`}
                </p>
              </div>
            </Card>
          </div>

          <div className="flex flex-col gap-1 text-sm text-slate-600">
            <p>GST you pay to the government: save it in Expenses as “GST paid to government”. It is then taken off here.</p>
            {s.sharedAcrossCompanies && <p>Input credit (GST on purchases and expenses) and GST paid are for all companies together.</p>}
            <p>Drafts and cancelled bills are not counted. Extra days rent and late fees count in the month of the bill date.</p>
          </div>

          <Card title="Sales with GSTIN (B2B)" meta="One line per bill where the customer gave a GSTIN">
            <div className="overflow-x-auto mt-3">
              <table className="cards cards-tab w-full text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-y border-slate-200">
                    <th className={thCls}>Bill no.</th>
                    <th className={thCls}>Date</th>
                    <th className={thCls}>Customer</th>
                    <th className={thCls}>Customer GSTIN</th>
                    <th className={thCls}>Place of supply</th>
                    <th className={`${thCls} text-right`}>Rate</th>
                    {taxHeads}
                    <th className={`${thCls} text-right`}>Bill total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.b2b.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-6 text-center text-slate-500">
                        No bills with a customer GSTIN in {data.month.label}
                      </td>
                    </tr>
                  ) : (
                    data.b2b.map((r) => (
                      <tr key={r.billId}>
                        <td data-label="Bill no." className={`${tdCls} font-medium`}>
                          <Link href={`/bills/${r.billId}`} className="text-blue-700 hover:underline">
                            {r.billNumber}
                          </Link>
                        </td>
                        <td data-label="Date" className={`${tdCls} whitespace-nowrap text-slate-600`}>{dateLabel(r.billDate)}</td>
                        <td className={`card-title ${tdCls} text-slate-900`}>{r.customerName}</td>
                        <td data-label="GSTIN" className={`${tdCls} font-mono text-slate-700`}>{r.customerGstin}</td>
                        <td data-label="Place of supply" className={`${tdCls} text-slate-700`}>{r.placeOfSupply}</td>
                        <td data-label="Rate" className={`${tdCls} text-right tabular-nums`}>{pct(r.rate)}</td>
                        <TaxCells a={r} />
                        <td className={`card-side ${tdCls} text-right tabular-nums font-medium`}>
                          {money(r.total)}
                          {r.damage > 0 && <span className="block text-xs font-normal text-slate-500">has {money(r.damage)} damage</span>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {data.b2b.length > 0 && (
                  <tfoot className="border-t border-slate-200 bg-slate-50/60 font-medium">
                    <tr>
                      <td colSpan={6} className={tdCls}>
                        Total of {data.b2bTotals.billCount} {data.b2bTotals.billCount === 1 ? "bill" : "bills"}
                      </td>
                      <TaxCells a={data.b2bTotals} />
                      <td data-label="Bill total" className={`${tdCls} text-right tabular-nums`}>{money(data.b2bTotals.total)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>

          <Card title="Sales without GSTIN (B2C)" meta="Totals by the state of the place of supply and GST rate">
            <div className="overflow-x-auto mt-3">
              <table className="cards w-full text-left text-sm min-w-[760px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-y border-slate-200">
                    <th className={thCls}>Place of supply</th>
                    <th className={`${thCls} text-right`}>Rate</th>
                    <th className={`${thCls} text-right`}>Bills</th>
                    {taxHeads}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.b2c.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No bills without a customer GSTIN in {data.month.label}
                      </td>
                    </tr>
                  ) : (
                    data.b2c.map((r) => (
                      <tr key={`${r.placeOfSupply}-${r.rate}`}>
                        <td className={`card-title ${tdCls} text-slate-900`}>{r.placeOfSupply}</td>
                        <td data-label="Rate" className={`${tdCls} text-right tabular-nums`}>{pct(r.rate)}</td>
                        <td data-label="Bills" className={`${tdCls} text-right tabular-nums`}>{r.billCount}</td>
                        <TaxCells a={r} />
                      </tr>
                    ))
                  )}
                </tbody>
                {data.b2c.length > 0 && (
                  <tfoot className="border-t border-slate-200 bg-slate-50/60 font-medium">
                    <tr>
                      <td colSpan={2} className={tdCls}>
                        Total
                      </td>
                      <td data-label="Bills" className={`${tdCls} text-right tabular-nums`}>{data.b2cTotals.billCount}</td>
                      <TaxCells a={data.b2cTotals} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>

          <Card title="HSN/SAC summary" meta="All bills of the month, one line per GST rate">
            <div className="overflow-x-auto mt-3">
              <table className="cards w-full text-left text-sm min-w-[760px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-y border-slate-200">
                    <th className={thCls}>SAC code</th>
                    <th className={`${thCls} text-right`}>Rate</th>
                    <th className={`${thCls} text-right`}>Bills</th>
                    {taxHeads}
                    <th className={`${thCls} text-right`}>Total GST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.hsn.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        No bills in {data.month.label}
                      </td>
                    </tr>
                  ) : (
                    data.hsn.map((r) => (
                      <tr key={r.rate}>
                        <td className={`card-title ${tdCls} font-mono`}>{r.sacCode || <span className="font-sans text-amber-700">Add the SAC code in Companies</span>}</td>
                        <td data-label="Rate" className={`${tdCls} text-right tabular-nums`}>{pct(r.rate)}</td>
                        <td data-label="Bills" className={`${tdCls} text-right tabular-nums`}>{r.billCount}</td>
                        <TaxCells a={r} />
                        <td data-label="Total GST" className={`${tdCls} text-right tabular-nums font-medium`}>{money(r.tax)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {data.hsn.length > 0 && (
                  <tfoot className="border-t border-slate-200 bg-slate-50/60 font-medium">
                    <tr>
                      <td colSpan={2} className={tdCls}>
                        Total
                      </td>
                      <td data-label="Bills" className={`${tdCls} text-right tabular-nums`}>{data.hsnTotals.billCount}</td>
                      <TaxCells a={data.hsnTotals} />
                      <td data-label="Total GST" className={`${tdCls} text-right tabular-nums`}>{money(data.hsnTotals.tax)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

export default function GstReportPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading…</p>}>
        <GstScreen />
      </Suspense>
    </OwnerOnly>
  );
}
