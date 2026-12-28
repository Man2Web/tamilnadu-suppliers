"use client";

import React, { Suspense, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import type { ProfitLoss } from "@/lib/books/reports";
import { financialYearOf, todayInIndia } from "@/lib/books/dashboard";
import { OwnerOnly, fieldCls, secondaryBtn } from "@/components/books/ui";
import {
  Card,
  CompanyPicker,
  MoneyRow,
  Notice,
  ReportsHub,
  money,
  reportTitle,
  useReport,
  useReportCompany,
} from "@/components/reports/ReportParts";
import DownloadExcel from "@/components/ui/DownloadExcel";

// ============================================================================
// Profit and loss: money earned (before GST) minus money spent, for a
// financial year or one month, for all companies or one. GST is not income
// and not spending. One company: its bills, and the expenses and purchases
// saved for it.
// ============================================================================

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** This financial year, last financial year, then each month from this month back to April of last year. */
function periodOptions(today: string) {
  const fy = financialYearOf(today);
  const last = financialYearOf(today, "previous");
  const options: Array<{ value: string; label: string }> = [
    { value: "fy:current", label: `This financial year (${fy.label})` },
    { value: "fy:previous", label: `Last financial year (${last.label})` },
  ];
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const stop = `${last.startYear}-04`;
  for (let i = 0; i < 24; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    options.push({ value: `month:${key}`, label: `${MONTHS[m - 1]} ${y}` });
    if (key === stop) break;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return options;
}

function ProfitLossScreen() {
  const today = todayInIndia();
  const options = useMemo(() => periodOptions(today), [today]);
  const [choice, setChoice] = useState("fy:current");
  const { companyId, setCompanyId, companies, apiParam } = useReportCompany();
  const [kind, value] = choice.split(":");
  const url = `/api/reports/profit-loss?${kind === "month" ? `month=${value}` : `fy=${value}`}${apiParam}`;
  const { data, error, loading } = useReport<ProfitLoss>(url);
  const loss = !!data && data.profit < 0;
  const manyCompanies = (companies?.length || 0) > 1;

  return (
    <div className="max-w-[1100px] mx-auto flex flex-col gap-6">
      <ReportsHub />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{reportTitle("Profit and loss", data?.company)}</h1>
          <p className="mt-1 text-base text-slate-500">
            {data ? `${data.period.label}${!data.company && manyCompanies ? " · All companies" : ""}` : "Money earned minus money spent"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full print:hidden">
          <CompanyPicker companies={companies} value={companyId} onChange={setCompanyId} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
          <select aria-label="Period" value={choice} onChange={(e) => setChoice(e.target.value)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!data}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
          <DownloadExcel
            file={`Profit and loss ${data?.period.label || ""}`}
            disabled={!data}
            className={secondaryBtn}
            sheets={() => {
              const d = data!;
              type Row = [string, number | null];
              const rows: Row[] = [
                ["MONEY EARNED (before GST)", null],
                ["Rent and charges", d.income.rent],
                ["Extra days rent and late fees", d.income.extraRent],
                ["Damage and missing charges", d.income.damage],
                ["Rounding off on bills", d.income.roundOff],
                ["Total money earned", d.income.total],
                ["MONEY SPENT", null],
                ...d.spending.categories.map((c): Row => [c.label, c.amount]),
                ["Stock and goods bought", d.spending.stock],
                ["Total money spent", d.spending.total],
                [loss ? "LOSS" : "PROFIT", d.profit],
                ["GST on sales (goes to the government, not counted above)", d.gstOnSales],
              ];
              return [
                {
                  name: "Profit and loss",
                  about: [d.company?.name || "All companies", d.period.label],
                  noTotal: true,
                  rows,
                  columns: [
                    { label: "", width: 56, value: (r: Row) => r[0] },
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

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="px-5 py-5">
              <p className="text-sm text-slate-500">Money earned</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{money(data.income.total)}</p>
              <p className="text-sm text-slate-500">
                From {data.income.billCount} {data.income.billCount === 1 ? "bill" : "bills"}, before GST
              </p>
            </Card>
            <Card className="px-5 py-5">
              <p className="text-sm text-slate-500">Money spent</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{money(data.spending.total)}</p>
              <p className="text-sm text-slate-500">Expenses and stock bought{data.company ? ` for ${data.company.name}` : ""}</p>
            </Card>
            <Card className="px-5 py-5">
              <p className="text-sm text-slate-500">{loss ? "Loss" : "Profit"}</p>
              <p className={`mt-1 text-2xl font-semibold tabular-nums ${loss ? "text-rose-700" : "text-emerald-700"}`}>{money(Math.abs(data.profit))}</p>
              <p className="text-sm text-slate-500">Money earned − money spent</p>
            </Card>
          </div>

          <Card title="Money earned (income)" meta="Bills by their bill date. Drafts and cancelled bills are not counted." className="pb-3">
            <div className="px-5 mt-2">
              <MoneyRow label="Rent and charges" note="Items, transport, loading, labour and other charges, less discount, before GST" amount={data.income.rent} />
              <MoneyRow label="Extra days rent and late fees" note="Before GST" amount={data.income.extraRent} />
              <MoneyRow label="Damage and missing charges" amount={data.income.damage} />
              {Math.abs(data.income.roundOff) >= 0.01 && <MoneyRow label="Rounding off on bills" amount={data.income.roundOff} />}
              <MoneyRow label="Total money earned" amount={data.income.total} strong />
            </div>
          </Card>

          <Card title="Money spent" meta="GST you can claim back (vendor GSTIN saved) is not counted. GST paid to government is not counted." className="pb-3">
            <div className="px-5 mt-2">
              {data.spending.categories.map((c) => (
                <MoneyRow key={c.key} label={c.label} note={`${c.count} ${c.count === 1 ? "expense" : "expenses"}`} amount={c.amount} />
              ))}
              <MoneyRow
                label="Stock and goods bought"
                note={`${data.spending.purchaseCount} ${data.spending.purchaseCount === 1 ? "purchase" : "purchases"}`}
                amount={data.spending.stock}
              />
              <MoneyRow label="Total money spent" amount={data.spending.total} strong />
            </div>
          </Card>

          <Card className="px-5 py-4">
            <MoneyRow label={loss ? "Loss" : "Profit"} note="Money earned − money spent" amount={Math.abs(data.profit)} tone={loss ? "bad" : "good"} />
          </Card>

          <div className="flex flex-col gap-1 text-sm text-slate-600">
            <p>Stock you buy is counted as spending here. Ask your CA if it should be shown as an asset.</p>
            <p>GST on sales ({money(data.gstOnSales)}) is not income: it goes to the government. Security deposits are not income either.</p>
            {data.company && <p>Only bills of {data.company.name}, and expenses and purchases saved for {data.company.name}, are counted.</p>}
          </div>
        </>
      )}
    </div>
  );
}

export default function ProfitLossPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<p className="py-12 text-center text-base text-slate-500">Loading…</p>}>
        <ProfitLossScreen />
      </Suspense>
    </OwnerOnly>
  );
}
