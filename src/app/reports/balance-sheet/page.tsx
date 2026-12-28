"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import type { BalanceSheet } from "@/lib/books/reports";
import { todayInIndia } from "@/lib/books/dashboard";
import { OwnerOnly, fieldCls, secondaryBtn } from "@/components/books/ui";
import { Card, CompanyPicker, MoneyRow, Notice, ReportsHub, dateLabel, money, useReport, useReportCompany } from "@/components/reports/ReportParts";
import DownloadExcel from "@/components/ui/DownloadExcel";

// ============================================================================
// Balance sheet on one date: what the business has, what it owes, and the
// owner's money in the business (worked out as the difference).
// Always for all companies together: cash and bank are shared, so it is not
// split. With a company chosen it says so in one plain line.
// ============================================================================

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function BalanceSheetScreen() {
  const today = todayInIndia();
  const [date, setDate] = useState(today);
  const { companyId, setCompanyId, companies, apiParam } = useReportCompany();
  const { data, error, loading } = useReport<BalanceSheet>(`/api/reports/balance-sheet?date=${date}${apiParam}`);
  const have = data?.have;
  const manyCompanies = (companies?.length || 0) > 1;
  const owe = data?.owe;

  return (
    <div className="max-w-[1200px] mx-auto flex flex-col gap-6">
      <ReportsHub />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Balance sheet</h1>
          <p className="mt-1 text-base text-slate-500">
            What the business has and what it owes{manyCompanies ? " (all companies together)" : ""}, on {dateLabel(date)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full print:hidden">
          <CompanyPicker companies={companies} value={companyId} onChange={setCompanyId} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
          <label className="flex items-center gap-2 text-sm text-slate-600">
            On
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value > today ? today : e.target.value)}
              className={`${fieldCls} sm:w-auto! h-10 text-sm`}
            />
          </label>
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!data}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
          <DownloadExcel
            file={`Balance sheet ${dateLabel(date)}`}
            disabled={!data}
            className={secondaryBtn}
            sheets={() => {
              type Row = [string, number | null];
              const h = have!;
              const o = owe!;
              const rows: Row[] = [
                ["WHAT YOU HAVE", null],
                ...h.accounts.map((a): Row => [a.name, a.balance]),
                ["Money not in any account", h.notInAnyAccount],
                ["Money to collect from customers", h.toCollect.total],
                ["TDS held by customers", h.tdsToClaim.total],
                ["Paid to vendors in advance", h.paidToVendorsAhead],
                ["GST credit to use later", h.gstCredit],
                ["Total you have", h.total],
                ["WHAT YOU OWE", null],
                ["Money owed to vendors", o.vendors.total],
                ["Security deposits to give back", o.deposits.total],
                ["Customers' extra paid", o.customerExtra.total],
                ["Money taken on bills not sent yet", o.draftAdvances.total],
                ["GST to pay to government", o.gstToPay],
                ["Total you owe", o.total],
                ["OWNER'S MONEY IN THE BUSINESS", data!.ownerMoney],
              ];
              return [
                {
                  name: "Balance sheet",
                  about: ["All companies together", `On ${dateLabel(date)}`],
                  noTotal: true,
                  rows,
                  columns: [
                    { label: "", width: 44, value: (r: Row) => r[0] },
                    { label: "Amount", type: "money", value: (r: Row) => r[1] },
                  ],
                },
              ];
            }}
          />
        </div>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {loading && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {data && have && owe && (
        <>
          {data.company && <Notice>Balance sheet is for all companies together (cash and bank are shared).</Notice>}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title="What you have" className="pb-3">
              <div className="px-5 mt-2">
                {have.accounts.map((a) => (
                  <MoneyRow key={a.id} label={a.name} note={a.kind === "CASH" ? "Cash" : "Bank"} amount={a.balance} tone={a.balance < 0 ? "bad" : undefined} />
                ))}
                {Math.abs(have.notInAnyAccount) >= 0.01 && (
                  <MoneyRow
                    label="Money not in any account"
                    note={
                      <Link href="/banking" className="text-blue-700 hover:underline print:no-underline">
                        Fix in Cash and bank
                      </Link>
                    }
                    amount={have.notInAnyAccount}
                    tone="warn"
                  />
                )}
                <MoneyRow
                  label="Money to collect from customers"
                  note={have.toCollect.billCount ? `From ${count(have.toCollect.billCount, "bill", "bills")}` : "Nothing to collect"}
                  amount={have.toCollect.total}
                />
                <MoneyRow
                  label="TDS held by customers"
                  note={have.tdsToClaim.count ? "To claim in your income tax. All TDS up to this date." : "None"}
                  amount={have.tdsToClaim.total}
                />
                {have.paidToVendorsAhead >= 0.01 && <MoneyRow label="Paid to vendors in advance" amount={have.paidToVendorsAhead} />}
                {have.gstCredit >= 0.01 && <MoneyRow label="GST credit to use later" note="GST on purchases is more than GST on sales" amount={have.gstCredit} />}
                <MoneyRow label="Total you have" amount={have.total} strong />
              </div>
            </Card>

            <Card title="What you owe" className="pb-3">
              <div className="px-5 mt-2">
                <MoneyRow
                  label="Money owed to vendors"
                  note={owe.vendors.vendorCount ? `To ${count(owe.vendors.vendorCount, "vendor", "vendors")}` : "Nothing to pay"}
                  amount={owe.vendors.total}
                />
                <MoneyRow
                  label="Security deposits to give back"
                  note={owe.deposits.billCount ? `On ${count(owe.deposits.billCount, "bill", "bills")}` : "None held"}
                  amount={owe.deposits.total}
                />
                <MoneyRow
                  label="Customers' extra paid"
                  note={owe.customerExtra.billCount ? `Paid more than the bill on ${count(owe.customerExtra.billCount, "bill", "bills")}` : "None"}
                  amount={owe.customerExtra.total}
                />
                {owe.draftAdvances.total >= 0.01 && (
                  <MoneyRow
                    label="Money taken on bills not sent yet"
                    note={`On ${count(owe.draftAdvances.billCount, "draft bill", "draft bills")}`}
                    amount={owe.draftAdvances.total}
                  />
                )}
                <MoneyRow
                  label="GST to pay to government"
                  note={`GST on sales ${money(data.gst.collected)} − GST on purchases ${money(data.gst.inputCredit)} − GST paid ${money(data.gst.paidToGovernment)}`}
                  amount={owe.gstToPay}
                />
                <MoneyRow label="Total you owe" amount={owe.total} strong />
              </div>
            </Card>
          </div>

          <Card className="px-5 py-4">
            <MoneyRow
              label="Owner's money in the business"
              note="Worked out as the difference: what you have − what you owe"
              amount={data.ownerMoney}
              tone={data.ownerMoney < 0 ? "bad" : "good"}
            />
          </Card>

          <div className="flex flex-col gap-1 text-sm text-slate-600">
            <p>Owner&apos;s money includes the money you put in and the profit kept in the business.</p>
            <p>Stock and rental items are not counted here: they were counted as spending when bought. Ask your CA if they should be.</p>
            {date < today && <p>For an earlier date, bills are shown with their totals as they are today.</p>}
          </div>
        </>
      )}
    </div>
  );
}

export default function BalanceSheetPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading…</p>}>
        <BalanceSheetScreen />
      </Suspense>
    </OwnerOnly>
  );
}
