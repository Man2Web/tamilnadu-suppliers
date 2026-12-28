"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import { ArrowRight, RefreshCw } from "lucide-react";

// ============================================================================
// Business overview: what is out on rent, what is late, what is owed.
// Quiet cards and lists; the one chart (bills raised per day) carries the colour.
// ============================================================================

interface BillRow {
  id: string;
  billNumber: string;
  customerName: string;
  status: string;
  expectedReturnDate: string | null;
  overdueDays: number;
  grandTotal: number;
  balanceDue: number;
}

interface QuoteRow {
  id: string;
  quotationNumber: string;
  customerName: string;
  status: string;
  quotationDate?: string;
  grandTotal: number;
}

interface Summary {
  summaryCards: {
    activeRentalBills: number;
    productsAwaitingReturn: number;
    overdueRentals: number;
    quotationsAwaitingCustomerResponse: number;
    returnsAwaitingInspection: number;
    billsAwaitingPaymentOrClosure: number;
  };
  charts: {
    billStages: { booked: number; onRent: number; inspection: number; settlement: number; finished: number };
    quotationWorkflow: { draft: number; sent: number; accepted: number; rejected: number; converted: number };
    stockCondition: { owned: number; available: number; onRent: number; damaged: number; missing: number };
    paymentOverview: { collected: number; outstanding: number; paidCount: number; partlyPaidCount: number; unpaidCount: number };
    rentalActivityOverTime: Array<{ date: string; label: string; quotations: number; bills: number }>;
  };
  actionCenter: {
    overdueBills: BillRow[];
    productsAwaitingReturn: BillRow[];
    returnsAwaitingInspection: BillRow[];
    quotationsAwaitingAction: QuoteRow[];
    billsAwaitingPaymentOrClosure: BillRow[];
  };
}

const EMPTY: Summary = {
  summaryCards: {
    activeRentalBills: 0,
    productsAwaitingReturn: 0,
    overdueRentals: 0,
    quotationsAwaitingCustomerResponse: 0,
    returnsAwaitingInspection: 0,
    billsAwaitingPaymentOrClosure: 0,
  },
  charts: {
    billStages: { booked: 0, onRent: 0, inspection: 0, settlement: 0, finished: 0 },
    quotationWorkflow: { draft: 0, sent: 0, accepted: 0, rejected: 0, converted: 0 },
    stockCondition: { owned: 0, available: 0, onRent: 0, damaged: 0, missing: 0 },
    paymentOverview: { collected: 0, outstanding: 0, paidCount: 0, partlyPaidCount: 0, unpaidCount: 0 },
    rentalActivityOverTime: [],
  },
  actionCenter: {
    overdueBills: [],
    productsAwaitingReturn: [],
    returnsAwaitingInspection: [],
    quotationsAwaitingAction: [],
    billsAwaitingPaymentOrClosure: [],
  },
};

const rupees = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;
const count = (n: number) => (n || 0).toLocaleString("en-IN");
const shortDate = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—";
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`bg-white rounded-xl border border-slate-200 ${className}`}>{children}</section>;
}

function CardHeader({ title, meta, href, linkLabel }: { title: string; meta?: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pt-4 pb-3">
      <div>
        <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
        {meta && <p className="text-xs text-slate-500 mt-0.5">{meta}</p>}
      </div>
      {href && (
        <Link href={href} className="shrink-0 inline-flex items-center gap-1 text-sm text-blue-700 hover:text-blue-800 hover:underline">
          {linkLabel}
          <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
        </Link>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  caption,
  href,
  alert,
}: {
  label: string;
  value: number;
  caption: string;
  href: string;
  alert?: boolean;
}) {
  const hot = alert && value > 0;
  return (
    <Link
      href={href}
      className="group bg-white rounded-xl border border-slate-200 px-5 py-4 hover:border-slate-300 hover:shadow-sm transition"
    >
      <div className="flex items-center gap-2 text-sm text-slate-600">
        {hot && <span className="w-1.5 h-1.5 rounded-full bg-rose-600" aria-hidden />}
        {label}
      </div>
      <div className={`mt-2 text-[28px] leading-8 font-semibold tabular-nums ${hot ? "text-rose-700" : "text-slate-900"}`}>
        {count(value)}
      </div>
      <div className="mt-1 text-xs text-slate-500">{caption}</div>
    </Link>
  );
}

/** A ranked list with thin bars; only the row that matters gets the accent. */
function BarList({
  rows,
  total,
}: {
  rows: Array<{ label: string; value: number; accent?: boolean; warn?: boolean }>;
  total: number;
}) {
  return (
    <ul className="px-5 pb-5 space-y-3">
      {rows.map((r) => {
        const pct = total > 0 ? Math.min(100, (r.value / total) * 100) : 0;
        return (
          <li key={r.label}>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-slate-700">{r.label}</span>
              <span className={`tabular-nums font-medium ${r.warn && r.value > 0 ? "text-rose-700" : "text-slate-900"}`}>
                {count(r.value)}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${r.accent ? "bg-blue-700" : r.warn ? "bg-rose-500" : "bg-slate-400"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Bill / quotation number, set like a stamped docket number. */
function DocNo({ children }: { children: React.ReactNode }) {
  return (
    <span className="pill pill-gray shrink-0">
      {children}
    </span>
  );
}

function ListRow({
  href,
  docNo,
  name,
  meta,
  right,
  rightTone = "default",
}: {
  href: string;
  docNo: string;
  name: string;
  meta: string;
  right: string;
  rightTone?: "default" | "alert";
}) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-slate-50 transition-colors">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <DocNo>{docNo}</DocNo>
            <span className="text-sm text-slate-900 truncate">{name}</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">{meta}</div>
        </div>
        <span className={`shrink-0 text-sm tabular-nums ${rightTone === "alert" ? "text-rose-700 font-medium" : "text-slate-900"}`}>
          {right}
        </span>
      </Link>
    </li>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 pb-5 pt-1 text-sm text-slate-500">{children}</p>;
}

/** Bills (accent) and quotations (neutral) raised per day. */
function ActivityChart({ days }: { days: Summary["charts"]["rentalActivityOverTime"] }) {
  const max = Math.max(1, ...days.map((d) => Math.max(d.bills, d.quotations)));
  const top = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const ticks = [top, (top * 3) / 4, top / 2, top / 4, 0];
  const H = 180;

  if (days.length === 0) return <Empty>No activity recorded yet.</Empty>;

  return (
    <div className="px-5 pb-5">
      <div className="relative flex gap-3" style={{ height: H + 24 }}>
        {/* Y axis */}
        <div className="flex flex-col justify-between text-2xs font-mono text-slate-400 tabular-nums text-right w-6 shrink-0" style={{ height: H }}>
          {ticks.map((t) => (
            <span key={t} className="leading-none -translate-y-1/2 first:translate-y-0 last:translate-y-0">
              {Number.isInteger(t) ? t : ""}
            </span>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          {/* Grid */}
          <div className="absolute inset-x-0 top-0 flex flex-col justify-between pointer-events-none" style={{ height: H }}>
            {ticks.map((t) => (
              <div key={t} className={`border-t ${t === 0 ? "border-slate-300" : "border-dashed border-slate-200"}`} />
            ))}
          </div>
          {/* Bars */}
          <div className="relative grid h-full" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((d, i) => {
              const isToday = i === days.length - 1;
              return (
                <div key={d.date} className="flex flex-col items-center">
                  <div className="flex items-end justify-center gap-1 w-full" style={{ height: H }}>
                    <div
                      title={`${d.label}: ${plural(d.bills, "bill")}`}
                      className="w-2.5 sm:w-3 rounded-t-sm bg-blue-700"
                      style={{ height: `${(d.bills / top) * H}px` }}
                    />
                    <div
                      title={`${d.label}: ${plural(d.quotations, "quotation")}`}
                      className="w-2.5 sm:w-3 rounded-t-sm bg-slate-300"
                      style={{ height: `${(d.quotations / top) * H}px` }}
                    />
                  </div>
                  <span
                    className={`mt-2 text-2xs whitespace-nowrap ${isToday ? "text-slate-900 font-medium" : "text-slate-500"} ${
                      (days.length - 1 - i) % 2 === 1 ? "hidden 2xl:inline" : ""
                    }`}
                  >
                    {isToday ? "Today" : d.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export default function OverviewPage() {
  const { hasPermission } = useAuth();
  const canSeeStock = hasPermission("products:view") || hasPermission("inventory:availability");
  const [data, setData] = useState<Summary>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch("/api/dashboard/summary", { headers: { "Cache-Control": "no-cache" } });
      if (!res.ok) throw new Error();
      const json = await res.json();
      setData({
        summaryCards: { ...EMPTY.summaryCards, ...json.summaryCards },
        charts: { ...EMPTY.charts, ...json.charts },
        actionCenter: { ...EMPTY.actionCenter, ...json.actionCenter },
      });
    } catch {
      setError("Could not load the dashboard. Check the connection and refresh.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const { summaryCards: s, charts: c, actionCenter: a } = data;
  const pay = c.paymentOverview;
  const billed = pay.paidCount + pay.partlyPaidCount + pay.unpaidCount;
  const stageTotal = Object.values(c.billStages).reduce((x, y) => x + y, 0);
  const quoteTotal = Object.values(c.quotationWorkflow).reduce((x, y) => x + y, 0);
  const days = c.rentalActivityOverTime;
  const billsThisFortnight = days.reduce((x, d) => x + d.bills, 0);
  const quotesThisFortnight = days.reduce((x, d) => x + d.quotations, 0);

  const todayLabel = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

  // Zeros would look like real figures: wait for the first answer
  if (data === EMPTY && loading) return <p className="py-16 text-center text-base text-slate-500">Loading figures…</p>;

  return (
    <div className="max-w-[1600px] mx-auto space-y-6 pb-16">
      {/* Title */}
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Business overview</h1>
          <p className="text-sm text-slate-500 mt-1">{todayLabel}</p>
        </div>
        <button
          onClick={() => fetchDashboardData()}
          disabled={loading}
          className="inline-flex items-center gap-2 h-9 px-3 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 text-slate-500 ${loading ? "animate-spin" : ""}`} strokeWidth={1.75} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>
      )}

      {/* Key figures */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <Stat label="Bills out on rent" value={s.activeRentalBills} caption="Goods at customer sites" href="/bills" />
        <Stat label="Units on rent" value={s.productsAwaitingReturn} caption="To come back to the godown" href="/bills" />
        <Stat label="Overdue returns" value={s.overdueRentals} caption="Past the return date" href="/bills" alert />
        <Stat label="Open quotations" value={s.quotationsAwaitingCustomerResponse} caption="Waiting for the customer" href="/quotations" />
        <Stat label="Damage check" value={s.returnsAwaitingInspection} caption="Back, damage not decided yet" href="/bills" />
        <Stat label="Money to collect" value={s.billsAwaitingPaymentOrClosure} caption={`${rupees(pay.outstanding)} on these bills`} href="/bills/pending" />
      </div>

      {/* Activity + money */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-4 pb-4">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">Bills and quotations raised</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Last 14 days · {plural(billsThisFortnight, "bill")}, {plural(quotesThisFortnight, "quotation")}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-700" /> Bills
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Quotations
              </span>
            </div>
          </div>
          <ActivityChart days={days} />
        </Card>

        <Card>
          <CardHeader title="Payments" meta={`Across ${plural(billed, "bill")}`} href="/bills/pending" linkLabel="Money to collect" />
          <div className="px-5 pb-5 space-y-5">
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <div>
                <div className="text-sm text-slate-600">Collected</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{rupees(pay.collected)}</div>
              </div>
              <div>
                <div className="text-sm text-slate-600">Money to collect</div>
                <div className={`mt-1 text-2xl font-semibold tabular-nums ${pay.outstanding > 0 ? "text-rose-700" : "text-slate-900"}`}>
                  {rupees(pay.outstanding)}
                </div>
              </div>
            </div>

            <div>
              <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100">
                {billed > 0 && (
                  <>
                    <div className="bg-emerald-600" style={{ width: `${(pay.paidCount / billed) * 100}%` }} />
                    <div className="bg-amber-500" style={{ width: `${(pay.partlyPaidCount / billed) * 100}%` }} />
                    <div className="bg-rose-500" style={{ width: `${(pay.unpaidCount / billed) * 100}%` }} />
                  </>
                )}
              </div>
              <ul className="mt-3 space-y-2 text-sm">
                {[
                  { label: "Fully paid", n: pay.paidCount, dot: "bg-emerald-600" },
                  { label: "Part paid", n: pay.partlyPaidCount, dot: "bg-amber-500" },
                  { label: "Not paid", n: pay.unpaidCount, dot: "bg-rose-500" },
                ].map((r) => (
                  <li key={r.label} className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span className={`w-2 h-2 rounded-full ${r.dot}`} />
                      {r.label}
                    </span>
                    <span className="tabular-nums text-slate-900">{plural(r.n, "bill")}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      </div>

      {/* Breakdowns */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader title="Bills by stage" meta={plural(stageTotal, "bill") + " excluding cancelled"} href="/bills" linkLabel="All bills" />
          <BarList
            total={stageTotal}
            rows={[
              { label: "Booked", value: c.billStages.booked },
              { label: "Goods out", value: c.billStages.onRent, accent: true },
              { label: "Damage check", value: c.billStages.inspection },
              { label: "Goods back", value: c.billStages.settlement },
              { label: "Finished", value: c.billStages.finished },
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Quotations" meta={plural(quoteTotal, "quotation")} href="/quotations" linkLabel="All quotations" />
          <BarList
            total={quoteTotal}
            rows={[
              { label: "Not sent yet", value: c.quotationWorkflow.draft },
              { label: "Sent – waiting for OK", value: c.quotationWorkflow.sent, accent: true },
              { label: "Customer OK'd", value: c.quotationWorkflow.accepted },
              { label: "Bill made", value: c.quotationWorkflow.converted },
              { label: "Customer said no / expired", value: c.quotationWorkflow.rejected },
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Stock" meta={`${count(c.stockCondition.owned)} units owned`} href={canSeeStock ? "/inventory/products" : undefined} linkLabel="All items" />
          <BarList
            total={c.stockCondition.owned}
            rows={[
              { label: "In godown", value: c.stockCondition.available },
              { label: "On rent", value: c.stockCondition.onRent, accent: true },
              { label: "Damaged", value: c.stockCondition.damaged, warn: true },
              { label: "Missing", value: c.stockCondition.missing, warn: true },
            ]}
          />
        </Card>
      </div>

      {/* Follow-ups */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Needs attention</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-4">
          <Card>
            <CardHeader title="Overdue returns" meta={plural(s.overdueRentals, "bill")} href="/bills" linkLabel="Bills" />
            {a.overdueBills.length === 0 ? (
              <Empty>Nothing overdue. All rentals are within their return date.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100 pb-1">
                {a.overdueBills.map((b) => (
                  <ListRow
                    key={b.id}
                    href={`/bills/${b.id}`}
                    docNo={b.billNumber}
                    name={b.customerName}
                    meta={`Due back ${shortDate(b.expectedReturnDate)}`}
                    right={`${plural(b.overdueDays, "day")} late`}
                    rightTone="alert"
                  />
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Due back soon" meta={plural(s.activeRentalBills, "bill") + " on rent"} href="/bills" linkLabel="Bills" />
            {a.productsAwaitingReturn.length === 0 ? (
              <Empty>No bills are out on rent right now.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100 pb-1">
                {a.productsAwaitingReturn.map((b) => (
                  <ListRow
                    key={b.id}
                    href={`/bills/${b.id}`}
                    docNo={b.billNumber}
                    name={b.customerName}
                    meta={b.status === "PARTIALLY_RETURNED" ? "Part returned" : "Out on rent"}
                    right={shortDate(b.expectedReturnDate)}
                  />
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Open quotations"
              meta={plural(s.quotationsAwaitingCustomerResponse, "quotation")}
              href="/quotations"
              linkLabel="Quotations"
            />
            {a.quotationsAwaitingAction.length === 0 ? (
              <Empty>No quotations are waiting for a reply.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100 pb-1">
                {a.quotationsAwaitingAction.map((q) => (
                  <ListRow
                    key={q.id}
                    href={`/quotations/${q.id}`}
                    docNo={q.quotationNumber}
                    name={q.customerName}
                    meta={`Quoted ${shortDate(q.quotationDate)}`}
                    right={rupees(q.grandTotal)}
                  />
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Money to collect"
              meta={`${rupees(pay.outstanding)} on ${plural(s.billsAwaitingPaymentOrClosure, "bill")}`}
              href="/bills/pending"
              linkLabel="Open"
            />
            {a.billsAwaitingPaymentOrClosure.length === 0 ? (
              <Empty>Every bill is paid up.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100 pb-1">
                {a.billsAwaitingPaymentOrClosure.map((b) => (
                  <ListRow
                    key={b.id}
                    href={`/bills/${b.id}`}
                    docNo={b.billNumber}
                    name={b.customerName}
                    meta={`Bill total ${rupees(b.grandTotal)}`}
                    right={rupees(b.balanceDue)}
                  />
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
