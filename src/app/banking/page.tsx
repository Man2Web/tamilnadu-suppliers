"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, Plus } from "lucide-react";
import { countsInTotals, moneyMethodLabel, notInAnyAccountWords, type AccountSummary, type LedgerLine } from "@/lib/books/banking";
import type { MoneyAccount } from "@/lib/types/modules";
import { OwnerOnly, dateLabel, primaryBtn, rupees, secondaryBtn } from "@/components/books/ui";
import { AccountDialog, MoneyEntryDialog } from "@/components/books/BankingDialogs";

// ============================================================================
// Cash and bank (Zoho Books "Banking"): every account with its balance, and
// the latest money in and out. Open an account for its cash book / bank book.
// ============================================================================

interface Overview {
  today: string;
  accounts: AccountSummary[];
  unassigned: { count: number; moneyIn: number; moneyOut: number; methods: string[] };
  recent: Array<LedgerLine & { accountName: string }>;
}

function BankingScreen() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    null | { kind: "account"; account: MoneyAccount | null } | { kind: "move"; fromId?: string } | { kind: "in-out" }
  >(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/banking", { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Could not load cash and bank.");
      setData(body as Overview);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load cash and bank.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const saved = (message: string) => {
    setDialog(null);
    setNotice(message);
    load();
  };

  const allAccounts = data?.accounts.map((s) => s.account) || [];
  const active = (data?.accounts || []).filter((s) => s.account.isActive);
  // A switched-off account stays on this page (and in the total) while money is left in it.
  const shown = (data?.accounts || []).filter((s) => countsInTotals(s.account, s.balance));
  const total = shown.reduce((s, a) => s + a.balance, 0);
  const looseMethods = (data?.unassigned.methods || []).map(moneyMethodLabel).join(", ");

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Cash and bank</h1>
          <p className="mt-1 text-base text-slate-500">How much money is in hand and in the bank, and every rupee in and out</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setDialog({ kind: "account", account: null })} className={secondaryBtn}>
            <Plus className="w-4 h-4" strokeWidth={2} />
            Add account
          </button>
          <button type="button" onClick={() => setDialog({ kind: "in-out" })} className={secondaryBtn} disabled={active.length === 0}>
            Money in or out
          </button>
          <button type="button" onClick={() => setDialog({ kind: "move" })} className={primaryBtn} disabled={active.length < 2}>
            <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />
            Move money
          </button>
        </div>
      </header>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{error}</div>}

      {data && data.unassigned.count > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
          {notInAnyAccountWords(data.unassigned.moneyIn, data.unassigned.moneyOut)} {active.length > 0 ? "Edit an account" : "Add an account"}
          {looseMethods ? ` and tick ${looseMethods}.` : "."}
        </div>
      )}

      {!data && !error && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {shown.map((s) => (
              <section key={s.account.id} className="rounded-xl bg-white border border-slate-200 px-5 py-5 flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/banking/${s.account.id}`} className="text-[15px] font-semibold text-slate-900 hover:underline">
                      {s.account.name}
                    </Link>
                    <p className="mt-0.5 text-sm text-slate-500 truncate">
                      {s.account.kind === "CASH" ? "Cash" : ["Bank", s.account.bankName, s.account.accountLast4 ? `••${s.account.accountLast4}` : ""].filter(Boolean).join(" · ")}
                      {s.account.isActive ? "" : " · Switched off"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: "account", account: s.account })}
                    className="text-sm text-blue-700 hover:underline shrink-0"
                  >
                    Edit
                  </button>
                </div>
                <p className={`mt-4 text-3xl font-semibold tabular-nums ${s.balance < 0 ? "text-rose-700" : "text-slate-900"}`}>{rupees(s.balance)}</p>
                <p className="mt-1 text-sm text-slate-500">
                  This month: in <span className="text-slate-700 tabular-nums">{rupees(s.monthIn, 0)}</span> · out{" "}
                  <span className="text-slate-700 tabular-nums">{rupees(s.monthOut, 0)}</span>
                </p>
                {s.account.isActive ? (
                  <p className="mt-1 text-sm text-slate-500">
                    Takes: {s.account.usedFor.length ? s.account.usedFor.map(moneyMethodLabel).join(", ") : "nothing yet"}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-amber-800">
                    Switched off, but money is still in it.{" "}
                    {active.length > 0 && (
                      <button type="button" onClick={() => setDialog({ kind: "move", fromId: s.account.id })} className="text-blue-700 hover:underline">
                        Move the money out
                      </button>
                    )}
                  </p>
                )}
                <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                  <Link href={`/banking/${s.account.id}?period=today`} className="text-blue-700 hover:underline">
                    Today
                  </Link>
                  <Link href={`/banking/${s.account.id}`} className="text-blue-700 hover:underline">
                    This month
                  </Link>
                  <Link href={`/banking/${s.account.id}?period=year`} className="text-blue-700 hover:underline">
                    This year
                  </Link>
                </div>
              </section>
            ))}
            {shown.length === 0 && (
              <div className="md:col-span-2 xl:col-span-3 rounded-xl bg-white border border-slate-200 px-5 py-10 text-center">
                <p className="text-base text-slate-600">No accounts yet</p>
                <button type="button" onClick={() => setDialog({ kind: "account", account: null })} className={`${primaryBtn} mt-4`}>
                  <Plus className="w-4 h-4" strokeWidth={2} />
                  Add the first account
                </button>
              </div>
            )}
          </div>

          {shown.length > 1 && (
            <p className="text-base text-slate-600 -mt-2">
              All accounts together: <span className="font-semibold text-slate-900 tabular-nums">{rupees(total)}</span>
            </p>
          )}

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
            <h2 className="px-5 pt-5 pb-3 text-[15px] font-semibold text-slate-900">Latest money in and out</h2>
            {data.recent.length === 0 ? (
              <p className="px-5 pb-8 text-base text-slate-500">Nothing yet</p>
            ) : (
              <table className="cards w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-y border-slate-200">
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Account</th>
                    <th className="py-3 px-4 font-medium">Details</th>
                    <th className="py-3 px-4 font-medium text-right">Money in</th>
                    <th className="py-3 px-4 font-medium text-right">Money out</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((l) => (
                    <tr key={l.key} className="border-b border-slate-100 last:border-b-0">
                      <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-900">{dateLabel(l.date)}</td>
                      <td data-label="Account" className="py-3 px-4 text-slate-700">{l.accountName}</td>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      {dialog?.kind === "account" && (
        <AccountDialog account={dialog.account} accounts={allAccounts} onClose={() => setDialog(null)} onSaved={saved} />
      )}
      {(dialog?.kind === "move" || dialog?.kind === "in-out") && (
        <MoneyEntryDialog
          mode={dialog.kind}
          accounts={allAccounts}
          defaultAccountId={dialog.kind === "move" ? dialog.fromId : undefined}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
    </div>
  );
}

export default function BankingPage() {
  return (
    <OwnerOnly>
      <BankingScreen />
    </OwnerOnly>
  );
}
