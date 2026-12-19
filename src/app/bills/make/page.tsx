"use client";

// Make bill: a quick way to the end of a rental.
// Type the Bill no. -> record what came back (same "Goods coming back" form as the bill page) -> see / print the
// final bill. Money is taken on the bill page (Take payment opens its Payments panel); Finish bill shows here when done.

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2, Search } from "lucide-react";
import type { Bill, GatePass } from "@/lib/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import BillSummary from "@/components/makebill/BillSummary";
import ReturnsForm, { buildOutRows, type OutRow } from "@/components/makebill/ReturnsForm";
import FinalBill from "@/components/makebill/FinalBill";
import { StatusBadge, card, primaryBtn, secondaryBtn, stageOf } from "@/components/makebill/shared";

const norm = (v: unknown) => String(v ?? "").toLowerCase().trim();

/** Finds the one bill the typed text refers to: an exact bill number, a unique ending ("0001"), or a single match. */
function findBill(text: string, bills: Bill[]): Bill | null {
  const q = norm(text);
  if (!q) return null;
  const exact = bills.find((b) => norm(b.billNumber) === q);
  if (exact) return exact;
  const endings = bills.filter((b) => norm(b.billNumber).endsWith(q));
  if (endings.length === 1) return endings[0];
  const any = bills.filter((b) => norm(b.billNumber).includes(q));
  return any.length === 1 ? any[0] : null;
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

type Detail = {
  bill: Bill;
  /** Lines still out (only loaded while goods are out). */
  outRows: OutRow[] | null;
  /** How many lines were sent out in total (0 = no dispatch record found). */
  sentLines: number;
  outRowsError: string | null;
  /** Goes up on every load so the returns table starts fresh with the new numbers. */
  version: number;
};

function MakeBill() {
  const searchParams = useSearchParams();
  const [initialNo] = useState(() => searchParams.get("no") || "");
  const { hasPermission, loading: authLoading, fetchWithAuth } = useAuth();
  const canView = ROUTE_PERMISSIONS.billRead.some((p) => hasPermission(p));
  const canSaveReturns = ROUTE_PERMISSIONS.returnsProcess.some((p) => hasPermission(p));
  const canPrint = ROUTE_PERMISSIONS.billPdf.some((p) => hasPermission(p));
  const canTakePayment = hasPermission("payments:record");
  const canFinish = hasPermission("bills:close");

  const [bills, setBills] = useState<Bill[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState(initialNo);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(Boolean(initialNo));
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Only the latest lookup may change the screen (an older, slower one is dropped).
  const requestRef = useRef(0);

  /** Loads the full bill, and while goods are out, what is still out. `quiet` keeps the current screen while reloading. */
  const loadDetail = useCallback(
    async (id: string, quiet = false): Promise<Bill | null> => {
      const req = ++requestRef.current;
      if (!quiet) {
        setDetailLoading(true);
        setDetailError(null);
      }
      try {
        const res = await fetchWithAuth(`/api/bills/${id}`);
        const data = await res.json().catch(() => ({}));
        if (res.status === 403) throw new Error("You do not have permission to open this bill.");
        if (!res.ok) throw new Error(data.error || "Could not open this bill.");
        const bill = data as Bill;

        let outRows: OutRow[] | null = null;
        let sentLines = 0;
        let outRowsError: string | null = null;
        if (stageOf(bill) === "returns") {
          try {
            const gpRes = await fetchWithAuth(`/api/operations/gate-passes?billId=${encodeURIComponent(bill.id)}`);
            const gpData = await gpRes.json().catch(() => null);
            if (gpRes.status === 403) throw new Error("You do not have permission to see the goods sent for this bill.");
            if (!gpRes.ok) throw new Error(gpData?.error || "Could not load the goods sent for this bill.");
            const gatePasses: GatePass[] = Array.isArray(gpData) ? gpData : gpData?.gatePasses || [];
            ({ rows: outRows, sentLines } = buildOutRows(bill, gatePasses));
          } catch (e) {
            outRowsError = errorText(e, "Could not load the goods sent for this bill.");
          }
        }

        if (req !== requestRef.current) return null;
        setDetail((prev) => ({ bill, outRows, sentLines, outRowsError, version: (prev?.version ?? 0) + 1 }));
        setBills((prev) => prev.map((b) => (b.id === bill.id ? { ...b, status: bill.status } : b)));
        return bill;
      } catch (e) {
        if (req !== requestRef.current) return null;
        if (!quiet) setDetail(null);
        setDetailError(errorText(e, "Could not open this bill."));
        return null;
      } finally {
        if (req === requestRef.current) setDetailLoading(false);
      }
    },
    [fetchWithAuth]
  );

  useEffect(() => {
    let ignore = false;
    fetchWithAuth("/api/bills")
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        return (Array.isArray(data) ? data : []) as Bill[];
      })
      .then((list) => {
        if (ignore) return;
        setBills(list);
        setListLoading(false);
        if (!initialNo) return;
        const match = findBill(initialNo, list);
        if (!match) {
          setDetailLoading(false);
          setDetailError(`No bill found with number "${initialNo}".`);
          return;
        }
        setQuery(match.billNumber);
        loadDetail(match.id);
      })
      .catch((e: unknown) => {
        if (ignore) return;
        setListError(errorText(e, "Could not load bills."));
        setListLoading(false);
        setDetailLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [initialNo, fetchWithAuth, loadDetail]);

  const suggestions = useMemo(() => {
    const q = norm(query);
    if (!q) return [] as Bill[];
    return bills
      .map((b) => {
        const no = norm(b.billNumber);
        let score = -1;
        if (no === q) score = 0;
        else if (no.endsWith(q)) score = 1;
        else if (no.includes(q)) score = 2;
        else if (norm(b.customerName).includes(q) || norm(b.customerPhone).includes(q)) score = 3;
        return { b, score };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || String(b.b.billDate).localeCompare(String(a.b.billDate)))
      .slice(0, 8)
      .map((x) => x.b);
  }, [bills, query]);

  const recentBills = useMemo(
    () =>
      [...bills]
        .sort((a, b) => String(b.createdAt || b.billDate).localeCompare(String(a.createdAt || a.billDate)))
        .slice(0, 8),
    [bills]
  );

  const openBill = async (bill: Bill) => {
    setQuery(bill.billNumber);
    setShowSuggestions(false);
    setNotice(null);
    const full = await loadDetail(bill.id);
    if (full) window.history.replaceState(null, "", `/bills/make?no=${encodeURIComponent(full.billNumber)}`);
  };

  const searchNow = () => {
    if (showSuggestions && suggestions[highlight]) {
      openBill(suggestions[highlight]);
      return;
    }
    const match = findBill(query, bills);
    if (match) {
      openBill(match);
    } else if (query.trim()) {
      setDetail(null);
      setNotice(null);
      setShowSuggestions(true);
      setDetailError(
        suggestions.length > 1
          ? `Several bills match "${query.trim()}". Pick one from the list.`
          : `No bill found with number "${query.trim()}".`
      );
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      searchNow();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setShowSuggestions(true);
      setHighlight((h) => Math.min(h + 1, Math.max(suggestions.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Escape") {
      setShowSuggestions(false);
    }
  };

  const onReturnsSaved = async () => {
    if (!detail) return;
    setNotice("Saved. Returned goods recorded.");
    await loadDetail(detail.bill.id, true);
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.
  if (authLoading) return <div className="py-12 text-center text-sm text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-base text-amber-800">
        You do not have permission to open bills.
      </div>
    );
  }

  const bill = detail?.bill;
  const stage = bill ? stageOf(bill) : null;

  return (
    <div className="space-y-5 max-w-[1200px] mx-auto pb-12">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Make bill</h1>
        <p className="text-sm text-slate-600 mt-1">
          When goods come back, type the Bill no. Record what came back, then print the bill and take payment.
        </p>
      </div>

      {/* Bill no. */}
      <section className={card}>
        <label htmlFor="bill-entry-no" className="block text-base font-medium text-slate-900">
          Bill no.
        </label>
        <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <Search
              className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              id="bill-entry-no"
              type="text"
              autoFocus
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
                setHighlight(0);
                setDetailError(null);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={onKeyDown}
              placeholder="e.g. 0001"
              role="combobox"
              aria-expanded={showSuggestions && suggestions.length > 0}
              aria-controls="bill-suggestions"
              aria-autocomplete="list"
              className="w-full h-12 pl-11 pr-3 bg-white border border-slate-300 rounded-lg text-xl font-mono font-medium text-slate-900 tabular-nums focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
            />
            {showSuggestions && suggestions.length > 0 && (
              <ul
                id="bill-suggestions"
                role="listbox"
                className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden text-sm"
              >
                {suggestions.map((b, i) => (
                  <li key={b.id} role="option" aria-selected={i === highlight}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => openBill(b)}
                      className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                        i === highlight ? "bg-blue-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="font-mono font-medium text-slate-900 tabular-nums">{b.billNumber}</span>
                        <span className="text-slate-600"> · {b.customerName}</span>
                        {b.customerPhone && <span className="text-slate-500 tabular-nums"> · {b.customerPhone}</span>}
                      </span>
                      <StatusBadge status={b.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" onClick={searchNow} disabled={listLoading} className={primaryBtn}>
            {listLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
            ) : (
              <Search className="w-5 h-5" strokeWidth={1.75} />
            )}
            Find bill
          </button>
        </div>

        {listError && (
          <div role="alert" className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800">
            {listError}
          </div>
        )}
        {detailError && (
          <div role="alert" className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" strokeWidth={1.75} />
            {detailError}
          </div>
        )}

        {!detail && !detailLoading && recentBills.length > 0 && (
          <div className="mt-4">
            <div className="text-sm text-slate-600 mb-2">Recent bills</div>
            <div className="flex flex-wrap gap-2">
              {recentBills.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => openBill(b)}
                  className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 font-mono text-sm text-slate-800 tabular-nums transition-colors"
                  title={b.customerName}
                >
                  {b.billNumber}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {detailLoading && (
        <div className="py-10 text-center text-base text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} /> Opening bill…
        </div>
      )}

      {bill && detail && !detailLoading && (
        <>
          <BillSummary bill={bill} />

          {notice && (
            <div
              role="status"
              className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-base text-emerald-800 flex items-center gap-2"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" strokeWidth={1.75} />
              {notice}
            </div>
          )}

          {stage === "cancelled" && (
            <section className={card}>
              <p className="text-lg font-medium text-rose-700">This bill is cancelled.</p>
              <p className="text-base text-slate-700 mt-1">Reason: {bill.cancelReason || "not written"}</p>
            </section>
          )}

          {stage === "not-sent" && (
            <section className={card}>
              <p className="text-lg font-medium text-slate-900">Goods for this bill have not been sent yet.</p>
              <p className="text-base text-slate-600 mt-1">
                Send the goods from the bill page first. Come back here when the goods return.
              </p>
              <Link href={`/bills/${bill.id}`} className={`${primaryBtn} mt-4`}>
                Open bill page
              </Link>
            </section>
          )}

          {stage === "returns" && detail.outRowsError && (
            <section className={card}>
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-base text-rose-800">
                {detail.outRowsError}
              </div>
              <button type="button" onClick={() => loadDetail(bill.id)} className={`${secondaryBtn} mt-4`}>
                Try again
              </button>
            </section>
          )}

          {stage === "returns" && detail.outRows && detail.outRows.length > 0 && (
            <ReturnsForm
              key={`${bill.id}:${detail.version}`}
              bill={bill}
              rows={detail.outRows}
              canSave={canSaveReturns}
              onSaved={onReturnsSaved}
            />
          )}

          {stage === "returns" && detail.outRows && detail.sentLines === 0 && (
            <section className={card}>
              <p className="text-lg font-medium text-slate-900">The list of goods sent for this bill was not found.</p>
              <p className="text-base text-slate-600 mt-1">Open the bill page to check what was sent on this bill.</p>
              <Link href={`/bills/${bill.id}`} className={`${primaryBtn} mt-4`}>
                Open bill page
              </Link>
            </section>
          )}

          {(stage === "final" ||
            (stage === "returns" && detail.outRows && detail.outRows.length === 0 && detail.sentLines > 0)) && (
            <FinalBill
              bill={bill}
              canPrint={canPrint}
              canTakePayment={canTakePayment}
              canFinish={canFinish}
              onFinished={async () => {
                setNotice("Bill finished.");
                await loadDetail(bill.id, true);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

export default function MakeBillPage() {
  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-slate-500">Loading…</div>}>
      <MakeBill />
    </Suspense>
  );
}
