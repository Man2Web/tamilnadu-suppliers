"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BooksDashboard, FinancialYearChoice } from "@/lib/books/dashboard";
import { notInAnyAccountWords } from "@/lib/books/banking";
import { useCompany } from "@/components/company/CompanyContext";

// ============================================================================
// Owner's Home (Zoho Books style). Billing staff see the simple step tiles
// on /dashboard instead.
// ============================================================================

const rupees = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Math.round(n || 0));

/** Short axis labels in the Indian way: ₹45K, ₹1.2L, ₹2.5Cr. */
function shortRupees(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${+(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `₹${+(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `₹${+(n / 1e3).toFixed(0)}K`;
  return `₹${Math.round(n)}`;
}

const dateLabel = (d: string) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

const PAYMENT_TYPE: Record<string, string> = {
  RENTAL_PAYMENT: "Rent",
  ADVANCE: "Advance",
  SECURITY_DEPOSIT: "Deposit",
  DEPOSIT_REFUND: "Deposit returned",
  DAMAGE_SETTLEMENT: "Damage",
  REFUND: "Money given back",
};
const PAYMENT_METHOD: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  ONLINE: "Online",
  CARD: "Card",
  OTHER: "Other",
};

// Older money to collect gets a warmer colour.
const AGE_COLOURS = ["#f6d7a7", "#f0a95c", "#dd7340", "#b5442c"];

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl bg-white border border-slate-200 ${className}`}>{children}</section>;
}

function CardHead({ title, meta, href, linkLabel }: { title: string; meta?: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
        {meta && <p className="mt-1 text-sm text-slate-500">{meta}</p>}
      </div>
      {href && (
        <Link href={href} className="inline-flex items-center gap-1 text-sm text-blue-700 hover:text-blue-800 hover:underline shrink-0">
          {linkLabel || "View"}
          <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
        </Link>
      )}
    </div>
  );
}

function Change({ now, before, beforeLabel, lowerIsBetter = false }: { now: number; before: number; beforeLabel: string; lowerIsBetter?: boolean }) {
  const diff = Math.round(now - before);
  if (diff === 0) return <p className="mt-2 text-sm text-slate-500">Same as {beforeLabel}</p>;
  const up = diff > 0;
  const good = lowerIsBetter ? !up : up;
  return (
    <p className="mt-2 text-sm text-slate-500">
      <span className={good ? "text-emerald-700" : "text-rose-700"}>
        {rupees(Math.abs(diff))} {up ? "more" : "less"}
      </span>{" "}
      than {beforeLabel}
    </p>
  );
}

interface TooltipRow {
  dataKey?: string | number;
  value?: number | string;
  payload?: { label: string; refunded: number };
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: TooltipRow[] }) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  const value = (key: string) => Number(payload.find((p) => p.dataKey === key)?.value || 0);
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm text-sm">
      <p className="font-medium text-slate-900">{row?.label}</p>
      <p className="mt-1 flex items-center gap-2 text-slate-600">
        <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Billed <span className="ml-auto pl-4 tabular-nums text-slate-900">{rupees(value("billed"))}</span>
      </p>
      <p className="mt-0.5 flex items-center gap-2 text-slate-600">
        <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> Received <span className="ml-auto pl-4 tabular-nums text-slate-900">{rupees(value("received"))}</span>
      </p>
      <p className="mt-0.5 flex items-center gap-2 text-slate-600">
        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Spent <span className="ml-auto pl-4 tabular-nums text-slate-900">{rupees(value("spent"))}</span>
      </p>
      {row && row.refunded > 0 && (
        <p className="mt-0.5 text-slate-500 tabular-nums">Deposits returned {rupees(row.refunded)}</p>
      )}
    </div>
  );
}

export default function BooksHome() {
  const [fy, setFy] = useState<FinancialYearChoice>("current");
  const [data, setData] = useState<BooksDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/dashboard/books?fy=${fy}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error || "Could not load the figures.");
        return body as BooksDashboard;
      })
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [fy, reload]);

  const refresh = () => {
    setData(null);
    setError(null);
    setReload((n) => n + 1);
  };

  return (
    <div className="flex flex-col gap-4 pt-2">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Money</h2>
          <p className="text-base text-slate-600">
            {data ? `${data.financialYear.label} · 1 Apr ${data.financialYear.start.slice(0, 4)} to 31 Mar ${data.financialYear.end.slice(0, 4)}` : "Money billed, received, spent and still to collect"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="fy-choice">Financial year</label>
          <select
            id="fy-choice"
            value={fy}
            onChange={(e) => {
              setData(null);
              setFy(e.target.value as FinancialYearChoice);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="current">This financial year</option>
            <option value="previous">Last financial year</option>
          </select>
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh figures"
            className="h-10 w-10 rounded-lg border border-slate-300 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-4 text-base text-rose-800 flex flex-wrap items-center gap-3">
          {error}
          <button type="button" onClick={refresh} className="underline">
            Try again
          </button>
        </div>
      )}

      {!data && !error && <div className="py-16 text-center text-base text-slate-500">Loading figures…</div>}

      {data && <DashboardBody data={data} />}
    </div>
  );
}

function DashboardBody({ data }: { data: BooksDashboard }) {
  const shared = useCompany().companies.length > 1 ? " · all companies" : "";
  const { receivables, thisMonth, depositsHeld, months, yearTotals, payables, spending } = data;
  const maxSpend = Math.max(1, ...spending.map((x) => x.amount));
  const ageTotal = receivables.buckets.reduce((s, b) => s + b.amount, 0);
  const maxOwed = Math.max(1, ...data.topCustomers.map((c) => c.amount));
  const hasMonths = months.some((m) => m.billed > 0 || m.received > 0 || m.spent > 0);

  return (
    <>
      {/* Money to collect, money we owe vendors, cash and bank */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card className="lg:col-span-2 pb-5">
          <CardHead
            title="Money to collect"
            meta={receivables.billCount === 0 ? "Nothing to collect" : `From ${receivables.billCount} ${receivables.billCount === 1 ? "bill" : "bills"}, by how old the bill is`}
            href="/bills/pending"
            linkLabel="Open"
          />
          <div className="px-5 mt-4">
            <p className="text-3xl font-semibold text-slate-900 tabular-nums">{rupees(receivables.total)}</p>
            {ageTotal > 0 && (
              <div className="mt-4 flex h-3 rounded-full overflow-hidden bg-slate-100" aria-hidden="true">
                {receivables.buckets.map((b, i) =>
                  b.amount > 0 ? (
                    <div key={b.label} style={{ width: `${(b.amount / ageTotal) * 100}%`, backgroundColor: AGE_COLOURS[i] }} />
                  ) : null
                )}
              </div>
            )}
            <dl className="mt-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-2 2xl:grid-cols-4 gap-4">
              {receivables.buckets.map((b, i) => (
                <div key={b.label}>
                  <dt className="flex items-center gap-2 text-sm text-slate-500">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: AGE_COLOURS[i] }} />
                    {b.label}
                  </dt>
                  <dd className="mt-1 text-lg font-medium text-slate-900 tabular-nums">{rupees(b.amount)}</dd>
                  <dd className="text-sm text-slate-500">
                    {b.count} {b.count === 1 ? "bill" : "bills"}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </Card>

        <Card className="pb-5">
          <CardHead
            title="Money we owe vendors"
            meta={payables.vendorCount === 0 ? "Nothing to pay" : `To ${payables.vendorCount} ${payables.vendorCount === 1 ? "vendor" : "vendors"}${shared}`}
            href="/purchases/payments"
            linkLabel="Open"
          />
          <div className="px-5 mt-4">
            <p className="text-3xl font-semibold text-slate-900 tabular-nums">{rupees(payables.total)}</p>
            {payables.top.length > 0 && (
              <ul className="mt-4 flex flex-col gap-3">
                {payables.top.map((v) => (
                  <li key={v.key} className="flex items-baseline justify-between gap-4">
                    <span className="text-[15px] text-slate-700 truncate">{v.name}</span>
                    <span className="text-[15px] font-medium text-slate-900 tabular-nums shrink-0">{rupees(v.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card className="pb-5">
          <CardHead title="Cash and bank" meta={`Money in hand and in the bank today${shared}`} href="/banking" linkLabel="Open" />
          <div className="px-5 mt-4">
            <p className={`text-3xl font-semibold tabular-nums ${data.cashAndBank.total < 0 ? "text-rose-700" : "text-slate-900"}`}>
              {rupees(data.cashAndBank.total)}
            </p>
            {data.cashAndBank.accounts.length > 0 ? (
              <ul className="mt-4 flex flex-col gap-3">
                {data.cashAndBank.accounts.map((a) => (
                  <li key={a.id}>
                    <Link href={`/banking/${a.id}`} className="flex items-baseline justify-between gap-4 hover:underline">
                      <span className="text-[15px] text-slate-700 truncate">
                        {a.name}
                        {a.isActive === false ? " (switched off)" : ""}
                      </span>
                      <span className={`text-[15px] font-medium tabular-nums shrink-0 ${a.balance < 0 ? "text-rose-700" : "text-slate-900"}`}>{rupees(a.balance)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-slate-500">No accounts yet</p>
            )}
            {notInAnyAccountWords(data.cashAndBank.notInAnyAccountIn ?? 0, data.cashAndBank.notInAnyAccountOut ?? 0) && (
              <p className="mt-3 text-sm text-amber-800">
                {notInAnyAccountWords(data.cashAndBank.notInAnyAccountIn ?? 0, data.cashAndBank.notInAnyAccountOut ?? 0)}{" "}
                <Link href="/banking" className="underline">
                  {data.cashAndBank.accounts.length > 0 ? "Edit an account" : "Add an account"}
                </Link>
              </p>
            )}
          </div>
        </Card>
      </div>

      {/* This month */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card className="px-5 py-5">
          <p className="text-sm text-slate-500">Billed in {thisMonth.label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(thisMonth.billed)}</p>
          <Change now={thisMonth.billed} before={thisMonth.previousBilled} beforeLabel={thisMonth.previousLabel} />
        </Card>
        <Card className="px-5 py-5">
          <p className="text-sm text-slate-500">Received in {thisMonth.label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(thisMonth.received)}</p>
          <Change now={thisMonth.received} before={thisMonth.previousReceived} beforeLabel={thisMonth.previousLabel} />
        </Card>
        <Card className="px-5 py-5">
          <p className="text-sm text-slate-500">Spent in {thisMonth.label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(thisMonth.spent)}</p>
          <p className="text-sm text-slate-500">Expenses + paid to vendors</p>
          <Change now={thisMonth.spent} before={thisMonth.previousSpent} beforeLabel={thisMonth.previousLabel} lowerIsBetter />
        </Card>
        <Card className="px-5 py-5">
          <p className="text-sm text-slate-500">Security deposits held</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(depositsHeld.total)}</p>
          <p className="mt-2 text-sm text-slate-500">
            To give back on {depositsHeld.billCount} {depositsHeld.billCount === 1 ? "bill" : "bills"}
          </p>
        </Card>
      </div>

      {/* Billed, received and spent, by month */}
      <Card className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-900">Billed, received and spent, by month</h2>
            <p className="mt-1 text-sm text-slate-500">
              {yearTotals.billCount} {yearTotals.billCount === 1 ? "bill" : "bills"} in {data.financialYear.label}. Spent = expenses + paid to vendors.
            </p>
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <div>
              <dt className="flex items-center gap-2 text-sm text-slate-500">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Billed
              </dt>
              <dd className="mt-0.5 text-lg font-medium text-slate-900 tabular-nums">{rupees(yearTotals.billed)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-sm text-slate-500">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> Received
              </dt>
              <dd className="mt-0.5 text-lg font-medium text-slate-900 tabular-nums">{rupees(yearTotals.received)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-sm text-slate-500">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Spent
              </dt>
              <dd className="mt-0.5 text-lg font-medium text-slate-900 tabular-nums">{rupees(yearTotals.spent)}</dd>
            </div>
            {yearTotals.refunded > 0 && (
              <div>
                <dt className="text-sm text-slate-500">Deposits returned</dt>
                <dd className="mt-0.5 text-lg font-medium text-slate-900 tabular-nums">{rupees(yearTotals.refunded)}</dd>
              </div>
            )}
          </dl>
        </div>
        {hasMonths ? (
          <div className="h-72 mt-4 px-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} barGap={2} barCategoryGap="24%" margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
                <CartesianGrid vertical={false} stroke="#eef0f3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "#6b7280", fontSize: 12 }} />
                <YAxis
                  tickFormatter={shortRupees}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                  tick={{ fill: "#6b7280", fontSize: 12 }}
                />
                <Tooltip cursor={{ fill: "#f3f4f6" }} content={<ChartTooltip />} />
                <Bar dataKey="billed" name="Billed" fill="#d1d1d6" radius={[3, 3, 0, 0]} maxBarSize={28} />
                <Bar dataKey="received" name="Received" fill="#e5161f" radius={[3, 3, 0, 0]} maxBarSize={28} />
                <Bar dataKey="spent" name="Spent" fill="#ff9500" radius={[3, 3, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="px-5 py-12 text-center text-base text-slate-500">No bills, payments or expenses in {data.financialYear.label} yet</p>
        )}
      </Card>

      {/* Who owes the most, where the money went, latest payments */}
      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
        <Card className="pb-2">
          <CardHead title="Who owes the most" meta="Money to collect, by customer" href="/bills/pending" linkLabel="All pending" />
          {data.topCustomers.length === 0 ? (
            <p className="px-5 py-8 text-base text-slate-500">Every customer has paid in full</p>
          ) : (
            <ul className="mt-3">
              {data.topCustomers.map((c) => (
                <li key={c.key} className="px-5 py-3 border-t border-slate-100 first:border-t-0">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-[15px] text-slate-900 truncate">{c.name}</span>
                    <span className="text-[15px] font-medium text-slate-900 tabular-nums shrink-0">{rupees(c.amount)}</span>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full rounded-full bg-slate-400" style={{ width: `${(c.amount / maxOwed) * 100}%` }} />
                    </div>
                    <span className="text-sm text-slate-500 shrink-0">
                      {c.bills} {c.bills === 1 ? "bill" : "bills"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="pb-2">
          <CardHead title="Where the money went" meta={`Expenses and vendor payments in ${data.financialYear.label}`} href="/expenses" linkLabel="Expenses" />
          {spending.length === 0 ? (
            <p className="px-5 py-8 text-base text-slate-500">No expenses recorded yet</p>
          ) : (
            <ul className="mt-3">
              {spending.map((x) => (
                <li key={x.key} className="px-5 py-3 border-t border-slate-100 first:border-t-0">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-[15px] text-slate-900 truncate">{x.label}</span>
                    <span className="text-[15px] font-medium text-slate-900 tabular-nums shrink-0">{rupees(x.amount)}</span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full bg-amber-500/70" style={{ width: `${(x.amount / maxSpend) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="pb-2">
          <CardHead title="Latest payments" meta="Money received and deposits returned" href="/finance/payments" linkLabel="Payments" />
          {data.recentPayments.length === 0 ? (
            <p className="px-5 py-8 text-base text-slate-500">No payments yet</p>
          ) : (
            <ul className="mt-3">
              {data.recentPayments.map((p) => {
                const out = p.type === "DEPOSIT_REFUND" || p.type === "REFUND";
                const row = (
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[15px] text-slate-900 truncate">{p.customerName}</p>
                      <p className="text-sm text-slate-500">
                        {dateLabel(p.date)} · {PAYMENT_TYPE[p.type] || p.type} · {PAYMENT_METHOD[p.method] || p.method}
                      </p>
                    </div>
                    <span className={`text-[15px] font-medium tabular-nums shrink-0 ${out ? "text-rose-700" : "text-slate-900"}`}>
                      {out ? "−" : ""}
                      {rupees(p.amount)}
                    </span>
                  </div>
                );
                return (
                  <li key={p.id} className="border-t border-slate-100 first:border-t-0">
                    {p.billId ? (
                      <Link href={`/bills/${p.billId}`} className="block px-5 py-3 hover:bg-slate-50">
                        {row}
                      </Link>
                    ) : (
                      <div className="px-5 py-3">{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
