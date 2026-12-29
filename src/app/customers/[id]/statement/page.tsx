"use client";

import { useLatest } from "@/lib/utils/useLatest";
import React, { use, useCallback, useEffect, useMemo, useState } from "react";
import { OtherCompany, useOtherCompany } from "@/components/company/OtherCompany";
import Link from "next/link";
import { ArrowLeft, BellRing, Loader2, Lock, MessageCircle, Printer } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatINR } from "@/lib/calculations/financial";
import { financialYearOf, todayInIndia } from "@/lib/books/dashboard";
import {
  balanceWords,
  customerReminderText,
  dateText,
  statementWhatsAppText,
  whatsAppLink,
  type CustomerStatement,
  type StatementCompany,
  type StatementPeriod,
  type StatementRange,
} from "@/lib/books/statement";
import DownloadExcel from "@/components/ui/DownloadExcel";

// ============================================================================
// Customer statement: opening balance, every bill and payment with a running
// balance, and what the customer owes at the end, in plain words. Print it, or
// send it on WhatsApp. "Remind on WhatsApp" asks the customer to pay.
// ============================================================================

interface StatementData {
  customer: { id: string; companyId?: string | null; name: string; mobile: string; whatsapp: string; address: string; gstin: string };
  company: StatementCompany | null;
  range: StatementRange;
  today: string;
  statement: CustomerStatement;
  dueNow: number;
  owingBills: Array<{ id: string; billNumber: string; billDate: string; balanceDue: number }>;
}

const primaryBtn =
  "inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-base font-semibold disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-300";
const secondaryBtn =
  "inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-base disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-blue-300";
const fieldCls =
  "h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";

/** India date (YYYY-MM-DD) of a saved time. */
const indiaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

export default function CustomerStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { isSuperAdmin, hasPermission, loading: authLoading } = useAuth();
  const canSee = isSuperAdmin || (hasPermission("customers:view") && hasPermission("bills:view"));
  const canRemind = isSuperAdmin || hasPermission("payments:record") || hasPermission("bills:view");

  const today = useMemo(() => todayInIndia(), []);
  const thisYear = financialYearOf(today, "current");
  const lastYear = financialYearOf(today, "previous");
  const [period, setPeriod] = useState<StatementPeriod>("this-year");
  const [dates, setDates] = useState({ from: thisYear.start, to: today });

  const [data, setData] = useState<StatementData | null>(null);
  const otherCompany = useOtherCompany(data?.customer);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastReminded, setLastReminded] = useState<string | null>(null);
  const [reminding, setReminding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ask = useLatest();
  const load = useCallback(async () => {
    const isLatest = ask();
    setLoading(true);
    try {
      const q = new URLSearchParams({ period });
      if (period === "dates") {
        q.set("from", dates.from);
        q.set("to", dates.to);
      }
      const res = await fetch(`/api/customers/${encodeURIComponent(id)}/statement?${q}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!isLatest()) return;
      if (!res.ok) throw new Error(body?.error || "Could not load the statement.");
      setData(body as StatementData);
      setError(null);
    } catch (e) {
      if (isLatest()) setError(e instanceof Error ? e.message : "Could not load the statement.");
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [ask, id, period, dates.from, dates.to]);

  useEffect(() => {
    if (authLoading || !canSee) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, authLoading, canSee]);

  // When was this customer last reminded (latest reminder on any bill with money to collect)
  const owingIds = (data?.owingBills || []).map((b) => b.id).join(",");
  useEffect(() => {
    if (!owingIds || !canRemind) return;
    let ignore = false;
    fetch(`/api/bills/reminders?ids=${encodeURIComponent(owingIds)}`, { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (ignore || !body?.reminders) return;
        const times = Object.values(body.reminders as Record<string, string>).sort();
        setLastReminded(times.length ? times[times.length - 1] : null);
      })
      .catch(() => undefined);
    return () => {
      ignore = true;
    };
  }, [owingIds, canRemind]);

  if (authLoading) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;
  if (otherCompany) return <OtherCompany company={otherCompany} word="customer" />;
  if (!canSee) {
    return (
      <div className="max-w-lg mx-auto mt-16 rounded-xl border border-amber-300 bg-amber-50 px-6 py-8 text-center">
        <Lock className="w-8 h-8 text-amber-700 mx-auto" />
        <p className="mt-3 text-lg font-medium text-amber-900">You cannot see customer statements</p>
        <p className="mt-2 text-base text-amber-800">A statement needs both “View customers” and “View bills”. Ask the owner to give you access.</p>
      </div>
    );
  }

  const s = data?.statement;
  const customer = data?.customer;
  const company = data?.company;
  const periodText = data ? `${dateText(data.range.from)} to ${dateText(data.range.to)}` : "";
  const closing = s ? balanceWords(s.closing) : null;
  const closingWhen = data ? (data.range.to >= data.today ? "Balance today" : `Balance on ${dateText(data.range.to)}`) : "";
  const phoneOk = Boolean(customer && whatsAppLink("x", customer.whatsapp, customer.mobile));

  const statementLink =
    data && s && customer
      ? whatsAppLink(
          statementWhatsAppText({
            customerName: customer.name,
            periodLabel: data.range.label,
            statement: s,
            companyName: company?.name,
            companyPhone: company?.phone,
          }),
          customer.whatsapp,
          customer.mobile
        )
      : null;
  const owes = Boolean(data && data.dueNow > 0.005 && data.owingBills.length > 0);
  const reminderLink =
    data && customer && owes
      ? whatsAppLink(
          customerReminderText({
            customerName: customer.name,
            dueNow: data.dueNow,
            asOn: data.today,
            bills: data.owingBills,
            companyName: company?.name,
            companyPhone: company?.phone,
          }),
          customer.whatsapp,
          customer.mobile
        )
      : null;

  const saveReminder = async () => {
    setReminding(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(id)}/reminder`, { method: "POST", credentials: "include", keepalive: true });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The reminder was not saved.");
      setLastReminded(body.remindedAt || new Date().toISOString());
      setNotice("Reminder saved in the bill history.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "The reminder was not saved.");
    } finally {
      setReminding(false);
    }
  };

  const tone =
    closing?.tone === "owe"
      ? "border-rose-200 bg-rose-50 text-rose-800"
      : closing?.tone === "extra"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : "border-slate-200 bg-white text-slate-800";
  const showDeposits = s && [s.deposits.opening, s.deposits.received, s.deposits.givenBack, s.deposits.held].some((v) => Math.abs(v) > 0.005);

  return (
    <div className="max-w-[1200px] mx-auto flex flex-col gap-5 pb-12 print:gap-3 print:pb-0">
      <div className="print:hidden">
        <Link href="/customers" className="inline-flex items-center gap-1.5 text-base text-blue-700 hover:underline">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
          Customers
        </Link>
      </div>

      {/* Printed header: the shop, the customer and the period */}
      {data && (
        <div className="hidden print:block border-b border-slate-300 pb-3">
          <div className="flex items-start justify-between gap-6">
            <div>
              <div className="text-xl font-bold text-slate-900">{company?.name || ""}</div>
              {company?.address && <div className="text-sm text-slate-700 whitespace-pre-line">{company.address}</div>}
              <div className="text-sm text-slate-700">
                {[company?.phone && `Phone: ${company.phone}`, company?.gstin && `GSTIN: ${company.gstin}`].filter(Boolean).join("   ")}
              </div>
            </div>
            <div className="text-right">
              <div className="text-lg font-semibold text-slate-900">Statement of account</div>
              <div className="text-sm text-slate-700">{periodText}</div>
              <div className="text-sm text-slate-500">Printed on {dateText(data.today)}</div>
            </div>
          </div>
          <div className="mt-3 text-sm text-slate-800">
            <div className="font-semibold text-base">To: {customer?.name}</div>
            {customer?.address && <div className="whitespace-pre-line">{customer.address}</div>}
            {[customer?.mobile && `Phone: ${customer.mobile}`, customer?.gstin && `GSTIN: ${customer.gstin}`].filter(Boolean).join("   ")}
          </div>
        </div>
      )}

      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Statement: {customer?.name || "…"}</h1>
          <p className="mt-1 text-base text-slate-600">{periodText || " "}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!s}>
              <Printer className="w-5 h-5" strokeWidth={1.5} />
              Print
            </button>
            <DownloadExcel
              file={`Statement ${customer?.name || ""} ${s ? `${dateText(s.from)} to ${dateText(s.to)}` : ""}`}
              disabled={!s}
              className={secondaryBtn}
              sheets={() => {
                type Row = { date: string; details: string; billNumber?: string | null; reference?: string | null; billAmount: number | null; paid: number | null; balance: number };
                const rows: Row[] = [
                  { date: s!.from, details: "Opening balance", billAmount: null, paid: null, balance: s!.opening },
                  ...s!.lines.map((l) => ({ date: l.date, details: l.kind === "BILL" ? "Bill" : [l.details, l.method].filter(Boolean).join(" · "), billNumber: l.billNumber, reference: l.reference, billAmount: l.billAmount || null, paid: l.paid || null, balance: l.balance })),
                  { date: s!.to, details: "Closing balance", billAmount: s!.billed, paid: s!.paidTotal, balance: s!.closing },
                ];
                return [
                  {
                    name: "Statement",
                    about: [customer?.name || "", `${dateText(s!.from)} to ${dateText(s!.to)}`],
                    noTotal: true,
                    rows,
                    columns: [
                      { label: "Date", type: "date", value: (r: Row) => r.date },
                      { label: "Details", width: 32, value: (r: Row) => r.details },
                      { label: "Bill no.", value: (r: Row) => r.billNumber },
                      { label: "Reference", value: (r: Row) => r.reference },
                      { label: "Bill amount", type: "money", value: (r: Row) => r.billAmount },
                      { label: "Paid", type: "money", value: (r: Row) => r.paid },
                      { label: "Balance", type: "money", value: (r: Row) => r.balance },
                    ],
                  },
                ];
              }}
            />
            {phoneOk ? (
              <a
                href={statementLink || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={owes && canRemind ? secondaryBtn : primaryBtn}
                aria-disabled={!statementLink}
              >
                <MessageCircle className="w-5 h-5" strokeWidth={1.5} />
                Send on WhatsApp
              </a>
            ) : (
              <button type="button" disabled className={secondaryBtn} title="This customer has no phone number">
                <MessageCircle className="w-5 h-5" strokeWidth={1.5} />
                {customer ? "No phone number" : "Loading…"}
              </button>
            )}
            {owes && canRemind && (
              phoneOk && reminderLink ? (
                <a
                  href={reminderLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    if (!reminding) saveReminder();
                  }}
                  className={primaryBtn}
                >
                  <BellRing className="w-5 h-5" strokeWidth={1.75} />
                  Remind on WhatsApp
                </a>
              ) : (
                <button type="button" disabled className={primaryBtn}>
                  <BellRing className="w-5 h-5" strokeWidth={1.75} />
                  {customer ? "No phone number" : "Loading…"}
                </button>
              )
            )}
          </div>
          {owes && canRemind && (
            <p className="text-sm text-slate-600">
              {lastReminded ? `Reminded on ${dateText(indiaDay(lastReminded))}` : "Not reminded yet"}
              {notice && <span className="block text-right text-slate-700">{notice}</span>}
            </p>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <label className="flex items-center gap-2 text-base text-slate-700">
          Show
          <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as StatementPeriod)} className={`${fieldCls} sm:w-auto!`}>
            <option value="this-year">This year ({thisYear.label})</option>
            <option value="last-year">Last year ({lastYear.label})</option>
            <option value="dates">Choose dates</option>
          </select>
        </label>
        {period === "dates" && (
          <>
            <label className="flex items-center gap-2 text-base text-slate-700">
              From
              <input type="date" value={dates.from} onChange={(e) => e.target.value && setDates((d) => ({ ...d, from: e.target.value }))} className={fieldCls} />
            </label>
            <label className="flex items-center gap-2 text-base text-slate-700">
              To
              <input type="date" value={dates.to} onChange={(e) => e.target.value && setDates((d) => ({ ...d, to: e.target.value }))} className={fieldCls} />
            </label>
          </>
        )}
        {loading && data && <Loader2 className="w-5 h-5 animate-spin text-slate-500" aria-label="Loading" />}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{error}</div>}
      {!data && !error && (
        <p className="py-12 text-center text-base text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-5 h-5 animate-spin" /> Loading…
        </p>
      )}

      {data && s && closing && (
        <>
          <div className={`rounded-xl border px-5 py-4 ${tone}`}>
            <div className="text-sm font-medium opacity-80">{closingWhen}</div>
            <div className="mt-0.5 text-2xl font-semibold">{closing.text}</div>
            {data.range.to < data.today && Math.abs(data.dueNow - s.closing) > 0.005 && (
              <div className="mt-1 text-base">Today: {balanceWords(data.dueNow).text}</div>
            )}
          </div>

          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3">
              <dt className="text-sm text-slate-500">Opening balance</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{formatINR(s.opening)}</dd>
              <dd className="text-xs text-slate-500">Before {dateText(s.from)}</dd>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3">
              <dt className="text-sm text-slate-500">Bills</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{formatINR(s.billed)}</dd>
              <dd className="text-xs text-slate-500">
                {s.billCount} {s.billCount === 1 ? "bill" : "bills"}
              </dd>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3">
              <dt className="text-sm text-slate-500">Paid</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-emerald-700">{formatINR(s.paidTotal)}</dd>
              {(s.tds > 0.005 || s.refunded > 0.005) && (
                <dd className="text-xs text-slate-500">
                  {[s.tds > 0.005 && `TDS ${formatINR(s.tds)}`, s.refunded > 0.005 && `less given back ${formatINR(s.refunded)}`].filter(Boolean).join(", ")}
                </dd>
              )}
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-4 py-3">
              <dt className="text-sm text-slate-500">Closing balance</dt>
              <dd className={`mt-1 text-xl font-semibold tabular-nums ${s.closing > 0.005 ? "text-rose-700" : "text-slate-900"}`}>{formatINR(s.closing)}</dd>
              <dd className="text-xs text-slate-500">On {dateText(s.to)}</dd>
            </div>
          </dl>

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto print:overflow-visible print:border-slate-300">
            <table className="cards w-full min-w-[720px] print:min-w-0 text-sm">
              <thead>
                <tr className="text-left text-slate-600 border-b border-slate-200 bg-slate-50">
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium">Details</th>
                  <th className="py-3 px-4 font-medium text-right">Bill amount</th>
                  <th className="py-3 px-4 font-medium text-right">Paid</th>
                  <th className="py-3 px-4 font-medium text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-100 bg-slate-50/60">
                  <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-600">{dateText(s.from)}</td>
                  <td className="card-title py-3 px-4 text-slate-700">Opening balance</td>
                  <td data-label="Bill amount" />
                  <td data-label="Paid" />
                  <td data-label="Balance" className="py-3 px-4 text-right tabular-nums font-medium text-slate-900">{formatINR(s.opening)}</td>
                </tr>
                {s.lines.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-base text-slate-500">
                      No bills or payments in these dates
                    </td>
                  </tr>
                )}
                {s.lines.map((l) => (
                  <tr key={l.key} className="border-b border-slate-100 break-inside-avoid">
                    <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-900">{dateText(l.date)}</td>
                    <td className="card-title py-3 px-4 text-slate-900">
                      {l.kind === "BILL" ? (
                        <>
                          Bill{" "}
                          {l.billId ? (
                            <Link href={`/bills/${l.billId}`} className="font-mono text-blue-700 hover:underline print:text-slate-900">
                              {l.billNumber}
                            </Link>
                          ) : (
                            <span className="font-mono">{l.billNumber}</span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className={l.kind === "REFUND" ? "text-amber-800" : undefined}>{l.details}</span>
                          {l.method && <span className="text-slate-600"> · {l.method}</span>}
                          <span className="block text-xs text-slate-500">
                            {[l.billNumber && `Bill ${l.billNumber}`, l.reference].filter(Boolean).join(" · ")}
                          </span>
                        </>
                      )}
                    </td>
                    <td data-label="Bill amount" className="py-3 px-4 text-right tabular-nums text-slate-900">{l.billAmount ? formatINR(l.billAmount) : ""}</td>
                    <td data-label="Paid" className={`py-3 px-4 text-right tabular-nums ${l.paid < 0 ? "text-amber-800" : "text-emerald-700"}`}>{l.paid ? formatINR(l.paid) : ""}</td>
                    <td data-label="Balance" className={`py-3 px-4 text-right tabular-nums ${l.balance > 0.005 ? "text-slate-900" : "text-emerald-700"}`}>{formatINR(l.balance)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50/60 font-medium">
                  <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-600">{dateText(s.to)}</td>
                  <td className="card-title py-3 px-4 text-slate-900">Closing balance</td>
                  <td data-label="Bill amount" className="py-3 px-4 text-right tabular-nums text-slate-900">{formatINR(s.billed)}</td>
                  <td data-label="Paid" className="py-3 px-4 text-right tabular-nums text-emerald-700">{formatINR(s.paidTotal)}</td>
                  <td data-label="Balance" className="py-3 px-4 text-right tabular-nums font-semibold text-slate-900">{formatINR(s.closing)}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <p className="text-sm text-slate-500 -mt-2">
            Balance is what you owe after each line. A minus (−) balance means you paid more than your bills. Money given back shows as a minus under Paid.
          </p>

          {showDeposits && (
            <section className="rounded-xl border border-amber-200 bg-amber-50/50 px-5 py-4 max-w-2xl break-inside-avoid">
              <h2 className="text-base font-semibold text-slate-900">Security deposit</h2>
              <p className="text-sm text-slate-600">Kept apart. It is given back to you and is not part of the balance above.</p>
              <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div>
                  <dt className="text-slate-500">At the start</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{formatINR(s.deposits.opening)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Given by you</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{formatINR(s.deposits.received)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Given back to you</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{formatINR(s.deposits.givenBack)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Still with us</dt>
                  <dd className="font-semibold tabular-nums text-amber-800">{formatINR(s.deposits.held)}</dd>
                </div>
              </dl>
            </section>
          )}
        </>
      )}
    </div>
  );
}
