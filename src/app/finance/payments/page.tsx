"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Lock, Search } from "lucide-react";
import type { Bill, Payment } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/components/makebill/shared";
import { PAID_BY as METHOD_LABEL, PAYMENT_FOR as TYPE_LABEL } from "@/lib/books/paymentLabels";

// ============================================================================
// Payments: find the bill, then take the money on the bill page (Payments → Take payment).
// The bill page has the one payment form. This page only finds the bill and lists recent payments.
// ============================================================================

function FindBillForPayment() {
  const params = useSearchParams();
  const router = useRouter();
  const { currentUser, isSuperAdmin, isAdmin, hasPermission, fetchWithAuth, loading: authLoading } = useAuth();
  const allowed = isSuperAdmin || hasPermission("payments:record");
  // Taking back a wrongly typed payment is for the owner / admin
  const canTakeBack = isSuperAdmin || isAdmin;

  const [bills, setBills] = useState<Bill[] | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentsLoaded, setPaymentsLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Old links (?bill=<id>) open that bill's payment form straight away
  const billParam = params.get("bill");
  useEffect(() => {
    if (billParam) router.replace(`/bills/${encodeURIComponent(billParam)}#payments`);
  }, [billParam, router]);

  const loadBills = () =>
    fetchWithAuth("/api/bills")
      .then((r) => r.json())
      .then((d) => setBills(Array.isArray(d) ? d : []))
      .catch(() => setBills([]));

  const loadPayments = () =>
    fetchWithAuth("/api/finance/payments")
      .then((r) => r.json())
      .then((d) => Array.isArray(d) && setPayments(d))
      .catch(() => {})
      .finally(() => setPaymentsLoaded(true));

  useEffect(() => {
    if (authLoading || !allowed) return;
    loadBills();
    loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, allowed]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // A cancelled bill takes no money
    return (bills || [])
      .filter((b) => b.status !== "CANCELLED")
      .filter((b) => [b.billNumber, b.customerName, b.customerPhone].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => Number(b.balanceDue || 0) - Number(a.balanceDue || 0))
      .slice(0, 12);
  }, [bills, query]);

  const billNumberOf = useMemo(() => new Map((bills || []).map((b) => [b.id, b.billNumber])), [bills]);

  const takeBack = async (p: Payment) => {
    const label = `${formatINR(p.amount)} (${TYPE_LABEL[p.paymentType] || "payment"})`;
    const reason = window.prompt(`Take back ${label}? It stays on record as "taken back" and the balance goes up again.\n\nWhy? (for example: typed wrong amount)`);
    if (reason === null) return;
    if (!reason.trim()) {
      setMessage({ ok: false, text: "Please write why the payment is being taken back." });
      return;
    }
    setBusyId(p.id);
    setMessage(null);
    try {
      const res = await fetchWithAuth(`/api/payments/${p.id}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The payment could not be taken back.");
      setMessage({ ok: true, text: `${label} taken back. The bill balance is updated.` });
      await Promise.all([loadBills(), loadPayments()]);
    } catch (e: unknown) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "The payment could not be taken back." });
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading || billParam) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;

  if (!allowed) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <Lock className="w-10 h-10 text-slate-400 mx-auto" strokeWidth={1.5} />
          <h1 className="text-xl font-semibold text-slate-900">You cannot take payments</h1>
          <p className="text-base text-slate-600">
            {currentUser?.name ? `${currentUser.name}, your` : "Your"} login is not allowed to enter payments. Please ask the owner or admin.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1200px] mx-auto space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Take payment</h1>
        <p className="text-sm text-slate-600 mt-1">Find the bill. The bill opens at Payments, where you type the amount and save.</p>
      </div>

      {/* Find the bill */}
      <section data-list className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">Which bill is this payment for?</h2>
        <label className="relative block">
          <span className="sr-only">Find bill</span>
          <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" strokeWidth={1.75} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type bill no., customer name or phone"
            className="w-full h-14 pl-12 pr-4 text-lg bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
          />
        </label>

        {!query.trim() ? (
          <p className="text-base text-slate-600">
            Start typing to find the bill. To see every bill with money to collect, open{" "}
            <Link href="/bills/pending" className="text-blue-800 underline">
              Money to collect
            </Link>
            .
          </p>
        ) : bills === null ? (
          <p className="text-base text-slate-500">Loading bills…</p>
        ) : matches.length === 0 ? (
          <p className="text-base text-slate-600">No bill found. Check the number or name.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {matches.map((b) => (
              <li key={b.id} data-row>
                <Link
                  href={`/bills/${b.id}#payments`}
                  className="w-full flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-left hover:bg-blue-50 transition-colors"
                >
                  <span className="font-mono text-sm text-slate-700 w-36 [overflow-wrap:anywhere]">{b.billNumber}</span>
                  <span className="flex-1 min-w-40">
                    <span className="block text-base text-slate-900">{b.customerName}</span>
                    {b.customerPhone && <span className="block text-sm text-slate-500 tabular-nums">{b.customerPhone}</span>}
                  </span>
                  <span className="text-right">
                    <span className="block text-xs text-slate-500">
                      {["CLOSED", "SETTLED", "PAID"].includes(String(b.status)) ? "Finished · to pay" : "To pay"}
                    </span>
                    <span className={`block text-base tabular-nums font-medium ${(b.balanceDue || 0) > 0.009 ? "text-rose-700" : "text-slate-500"}`}>
                      {formatINR(Math.max(0, Number(b.balanceDue || 0)))}
                    </span>
                    {Number(b.securityDepositHeld || 0) > 0.009 && (
                      <span className="block text-xs text-amber-800">Deposit held {formatINR(Number(b.securityDepositHeld || 0))}</span>
                    )}
                  </span>
                  <ChevronRight className="w-5 h-5 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {message && (
        <div
          role={message.ok ? "status" : "alert"}
          className={`p-3 rounded-lg border text-base ${message.ok ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-rose-50 border-rose-200 text-rose-800"}`}
        >
          {message.text}
        </div>
      )}

      {/* Recent payments */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">Recent payments</h2>
          {canTakeBack && (
            <Link href="/finance/received" className="text-sm text-blue-700 hover:underline">
              See all payments
            </Link>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="cards w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-y border-slate-200 [&_th]:font-medium">
                <th className="py-3 px-5">Receipt no.</th>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Bill no.</th>
                <th className="py-3 px-3">For</th>
                <th className="py-3 px-3">Paid by</th>
                <th className="py-3 px-3 text-right">Amount</th>
                <th className="py-3 px-5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-base text-slate-500">
                    {paymentsLoaded ? "No payments yet." : "Loading payments…"}
                  </td>
                </tr>
              ) : (
                payments.slice(0, 25).map((p) => {
                  const strike = p.isReversed ? "line-through text-slate-400" : "";
                  return (
                    <tr key={p.id} className={p.isReversed ? "bg-slate-50/60" : "hover:bg-slate-50"}>
                      <td data-label="Receipt no." className="py-3 px-5 min-w-32 font-mono text-slate-700 [overflow-wrap:anywhere]">
                        <div className={strike}>{p.paymentNumber || "—"}</div>
                        {p.referenceNumber && <div className="text-xs text-slate-500">Ref: {p.referenceNumber}</div>}
                      </td>
                      <td data-label="Date" className={`py-3 px-3 tabular-nums text-slate-700 ${strike}`}>{p.paymentDate ? formatDate(p.paymentDate) : "—"}</td>
                      <td className={`card-title py-3 px-3 text-slate-900 ${strike}`}>{p.customerName}</td>
                      <td data-label="Bill no." className="py-3 px-3 min-w-28 [overflow-wrap:anywhere]">
                        {p.billId ? (
                          <Link href={`/bills/${p.billId}#payments`} className="font-mono text-blue-800 hover:underline">
                            {billNumberOf.get(p.billId) || "Open bill"}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="For" className={`py-3 px-3 text-slate-700 ${strike}`}>{TYPE_LABEL[p.paymentType] || p.paymentType}</td>
                      <td data-label="Paid by" className={`py-3 px-3 text-slate-700 ${strike}`}>{METHOD_LABEL[p.paymentMethod] || p.paymentMethod}</td>
                      <td data-label="Amount" className={`card-side py-3 px-3 text-right tabular-nums ${p.isReversed ? "line-through text-slate-400" : "text-slate-900"}`}>
                        {formatINR(p.amount)}
                      </td>
                      <td className="card-actions py-3 px-5 text-right whitespace-nowrap">
                        {p.isReversed ? (
                          <span
                            className="pill pill-gray"
                            title={p.reversalReason ? `Why: ${p.reversalReason}` : undefined}
                          >
                            Taken back
                          </span>
                        ) : canTakeBack ? (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => takeBack(p)}
                            className="text-sm text-rose-700 hover:underline disabled:opacity-50"
                          >
                            {busyId === p.id ? "Taking back…" : "Take back"}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-base text-slate-500">Loading…</div>}>
      <FindBillForPayment />
    </Suspense>
  );
}
