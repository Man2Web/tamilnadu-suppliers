"use client";

import { useLatest } from "@/lib/utils/useLatest";
import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowLeftRight, Loader2, Printer, Trash2 } from "lucide-react";
import type { Statement } from "@/lib/books/banking";
import type { MoneyAccount } from "@/lib/types/modules";
import { OwnerOnly, dateLabel, fieldCls, primaryBtn, rupees, secondaryBtn } from "@/components/books/ui";
import { AccountDialog, MoneyEntryDialog } from "@/components/books/BankingDialogs";
import DownloadExcel from "@/components/ui/DownloadExcel";

// ============================================================================
// One account's book (cash book / bank book): opening balance, every rupee in
// and out with a running balance, closing balance. "Today" is the day book.
// ============================================================================

type Period = "today" | "yesterday" | "month" | "last-month" | "year" | "custom";

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

function rangeFor(period: Period, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const d = shiftDay(today, -1);
      return { from: d, to: d };
    }
    case "last-month": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${lastDay(py, pm)}` };
    }
    case "year": {
      const start = m >= 4 ? y : y - 1;
      return { from: `${start}-04-01`, to: today };
    }
    case "custom":
      return custom;
    default:
      return { from: `${today.slice(0, 7)}-01`, to: today };
  }
}

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

function AccountBook() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const today = todayIST();
  const initial = (params.get("period") as Period) || "month";
  const [period, setPeriod] = useState<Period>(["today", "yesterday", "month", "last-month", "year"].includes(initial) ? initial : "month");
  const [custom, setCustom] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const range = useMemo(() => rangeFor(period, today, custom), [period, today, custom]);

  const [statement, setStatement] = useState<Statement | null>(null);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; isActive: boolean }>>([]);
  const [fullAccounts, setFullAccounts] = useState<MoneyAccount[]>([]);
  /** Money in this account today (a switched-off account can still move money out). */
  const [balanceToday, setBalanceToday] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "edit" | "move" | "in-out">(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const ask = useLatest();
  const load = useCallback(async () => {
    const isLatest = ask();
    try {
      const [res, all] = await Promise.all([
        fetch(`/api/banking/accounts/${id}?from=${range.from}&to=${range.to}`, { credentials: "include", cache: "no-store" }),
        fetch("/api/banking", { credentials: "include", cache: "no-store" }),
      ]);
      const body = await res.json().catch(() => null);
      const allBody = await all.json().catch(() => null);
      if (!isLatest()) return;
      if (!res.ok) throw new Error(body?.error || "Could not load the account.");
      setStatement(body.statement as Statement);
      setAccounts(body.accounts || []);
      if (all.ok && allBody?.accounts) {
        setFullAccounts(allBody.accounts.map((s: { account: MoneyAccount }) => s.account));
        setBalanceToday(Number(allBody.accounts.find((s: { account: MoneyAccount; balance: number }) => s.account.id === id)?.balance) || 0);
      }
      setError(null);
    } catch (e) {
      if (isLatest()) setError(e instanceof Error ? e.message : "Could not load the account.");
    }
  }, [ask, id, range.from, range.to]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const saved = (message: string) => {
    setDialog(null);
    setNotice(message);
    load();
  };

  const removeEntry = async (entryId: string, label: string) => {
    if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
    setDeleting(entryId);
    try {
      const res = await fetch(`/api/banking/entries/${entryId}`, { method: "DELETE", credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not delete the entry.");
      setNotice(`${label} deleted`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the entry.");
    } finally {
      setDeleting(null);
    }
  };

  const account = statement?.account;
  const periodLabel =
    range.from === range.to ? dateLabel(range.from) : `${dateLabel(range.from)} to ${dateLabel(range.to)}`;

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-5">
      <div className="print:hidden">
        <Link href="/banking" className="inline-flex items-center gap-1.5 text-sm text-blue-700 hover:underline">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
          Cash and bank
        </Link>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{account ? `${account.name} book` : "Account book"}</h1>
          <p className="mt-1 text-base text-slate-500">{periodLabel}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button type="button" onClick={() => setDialog("edit")} className={secondaryBtn} disabled={!account}>
            Edit account
          </button>
          <button type="button" onClick={() => window.print()} className={secondaryBtn} disabled={!statement}>
            <Printer className="w-4 h-4" strokeWidth={1.5} />
            Print
          </button>
          <DownloadExcel
            file={`${account?.name || "Account"} book ${periodLabel}`}
            disabled={!statement}
            className={secondaryBtn}
            sheets={() => {
              const s = statement!;
              type Row = { date: string; details: string; reference?: string | null; moneyIn: number | null; moneyOut: number | null; balance: number };
              const rows: Row[] = [
                { date: s.from, details: "Opening balance", moneyIn: null, moneyOut: null, balance: s.opening },
                ...s.lines.map((l) => ({ date: l.date, details: l.details, reference: l.reference, moneyIn: l.moneyIn || null, moneyOut: l.moneyOut || null, balance: l.balance })),
                { date: s.to, details: "Closing balance", moneyIn: s.moneyIn, moneyOut: s.moneyOut, balance: s.closing },
              ];
              return [
                {
                  name: `${s.account.name} book`,
                  about: [periodLabel],
                  noTotal: true,
                  rows,
                  columns: [
                    { label: "Date", type: "date", value: (r: Row) => r.date },
                    { label: "Details", width: 44, value: (r: Row) => r.details },
                    { label: "Reference", value: (r: Row) => r.reference },
                    { label: "Money in", type: "money", value: (r: Row) => r.moneyIn },
                    { label: "Money out", type: "money", value: (r: Row) => r.moneyOut },
                    { label: "Balance", type: "money", value: (r: Row) => r.balance },
                  ],
                },
              ];
            }}
          />
          <button type="button" onClick={() => setDialog("in-out")} className={secondaryBtn} disabled={!account?.isActive}>
            Money in or out
          </button>
          <button
            type="button"
            onClick={() => setDialog("move")}
            className={primaryBtn}
            disabled={!account || (!account.isActive && Math.abs(balanceToday) < 0.005)}
          >
            <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />
            Move money
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {accounts.length > 1 && (
          <select aria-label="Account" value={id} onChange={(e) => router.push(`/banking/${e.target.value}?period=${period === "custom" ? "month" : period}`)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.isActive ? "" : " (switched off)"}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as Period)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="month">This month</option>
          <option value="last-month">Last month</option>
          <option value="year">This financial year</option>
          <option value="custom">Choose dates</option>
        </select>
        {period === "custom" && (
          <>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              From
              <input type="date" value={custom.from} max={today} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              To
              <input type="date" value={custom.to} max={today} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className={`${fieldCls} sm:w-auto! h-10 text-sm`} />
            </label>
          </>
        )}
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-800 print:hidden">{notice}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{error}</div>}
      {!statement && !error && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {statement && (
        <>
          {statement.startsBeforeOpening && (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              This account starts on {dateLabel(statement.account.openingDate)} with an opening balance of {rupees(statement.account.openingBalance)}. Money before
              that day is not counted.
            </p>
          )}

          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Opening balance", value: statement.opening },
              { label: "Money in", value: statement.moneyIn, tone: "text-emerald-700" },
              { label: "Money out", value: statement.moneyOut },
              { label: "Closing balance", value: statement.closing, strong: true },
            ].map((f) => (
              <div key={f.label} className="rounded-xl bg-white border border-slate-200 px-5 py-4">
                <dt className="text-sm text-slate-500">{f.label}</dt>
                <dd className={`mt-1 text-2xl font-semibold tabular-nums ${f.value < 0 ? "text-rose-700" : f.tone || "text-slate-900"}`}>{rupees(f.value)}</dd>
              </div>
            ))}
          </dl>

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
            <table className="cards w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium">Details</th>
                  <th className="py-3 px-4 font-medium text-right">Money in</th>
                  <th className="py-3 px-4 font-medium text-right">Money out</th>
                  <th className="py-3 px-4 font-medium text-right">Balance</th>
                  <th className="py-3 px-2 print:hidden" />
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-slate-100 bg-slate-50/60">
                  <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-600">{dateLabel(statement.from)}</td>
                  <td className="card-title py-3 px-4 text-slate-600">Opening balance</td>
                  <td data-label="Money in" />
                  <td data-label="Money out" />
                  <td data-label="Balance" className="py-3 px-4 text-right tabular-nums font-medium text-slate-900">{rupees(statement.opening)}</td>
                  <td className="card-actions print:hidden" />
                </tr>
                {statement.lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-base text-slate-500">
                      No money in or out {range.from === range.to ? "on this day" : "in these dates"}
                    </td>
                  </tr>
                )}
                {statement.lines.map((l) => (
                  <tr key={l.key} className="border-b border-slate-100">
                    <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-900">{dateLabel(l.date)}</td>
                    <td className="card-title py-3 px-4 text-slate-900">
                      {l.href ? (
                        <Link href={l.href} className="hover:underline">
                          {l.details}
                        </Link>
                      ) : (
                        l.details
                      )}
                      {l.reference && <span className="block text-xs text-slate-500">{l.reference}</span>}
                    </td>
                    <td data-label="Money in" className="py-3 px-4 text-right tabular-nums text-emerald-700">{l.moneyIn ? rupees(l.moneyIn) : ""}</td>
                    <td data-label="Money out" className="py-3 px-4 text-right tabular-nums text-slate-900">{l.moneyOut ? rupees(l.moneyOut) : ""}</td>
                    <td data-label="Balance" className={`py-3 px-4 text-right tabular-nums ${l.balance < 0 ? "text-rose-700" : "text-slate-700"}`}>{rupees(l.balance)}</td>
                    <td className="card-actions py-3 px-2 text-right print:hidden">
                      {l.deletable && (
                        <button
                          type="button"
                          onClick={() => removeEntry(l.sourceId, l.reference || "this entry")}
                          disabled={deleting === l.sourceId}
                          aria-label={`Delete ${l.reference || "entry"}`}
                          title="Delete entry"
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {deleting === l.sourceId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" strokeWidth={1.5} />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50/60">
                  <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-600">{dateLabel(statement.to)}</td>
                  <td className="card-title py-3 px-4 font-medium text-slate-900">Closing balance</td>
                  <td data-label="Money in" className="py-3 px-4 text-right tabular-nums font-medium text-emerald-700">{rupees(statement.moneyIn)}</td>
                  <td data-label="Money out" className="py-3 px-4 text-right tabular-nums font-medium text-slate-900">{rupees(statement.moneyOut)}</td>
                  <td data-label="Balance" className="py-3 px-4 text-right tabular-nums font-semibold text-slate-900">{rupees(statement.closing)}</td>
                  <td className="card-actions print:hidden" />
                </tr>
              </tbody>
            </table>
          </section>
        </>
      )}

      {dialog === "edit" && account && (
        <AccountDialog account={account} accounts={fullAccounts} onClose={() => setDialog(null)} onSaved={(m) => (m.includes("deleted") || m.includes("switched off") ? router.push("/banking") : saved(m))} />
      )}
      {(dialog === "move" || dialog === "in-out") && (
        <MoneyEntryDialog mode={dialog} accounts={fullAccounts} defaultAccountId={id} onClose={() => setDialog(null)} onSaved={saved} />
      )}
    </div>
  );
}

export default function AccountBookPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<div className="py-16 text-center text-base text-slate-500">Loading…</div>}>
        <AccountBook />
      </Suspense>
    </OwnerOnly>
  );
}
