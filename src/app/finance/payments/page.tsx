"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, ChevronRight, Loader2, Lock, Search, X } from "lucide-react";
import type { Bill, Payment } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import NumberInput from "@/components/ui/NumberInput";

// ============================================================================
// Take payment (Account entry).
// 1 Find the bill  ->  2 See what is still to pay  ->  3 Enter amount, how paid  ->  Save.
// Money that is not for a bill is kept under "Money not for a bill".
// ============================================================================

const METHODS: { value: string; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI / GPay / PhonePe" },
  { value: "BANK_TRANSFER", label: "Bank transfer" },
  { value: "CHEQUE", label: "Cheque" },
];

const TYPE_LABEL: Record<string, string> = {
  RENTAL_PAYMENT: "Bill payment",
  ADVANCE: "Advance",
  SECURITY_DEPOSIT: "Deposit (to return)",
  DEPOSIT_REFUND: "Deposit returned",
  DAMAGE_SETTLEMENT: "Damage charge",
};

const METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  CARD: "Card",
  ONLINE: "Online",
  OTHER: "Other",
};

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const inputCls =
  "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";

function MethodPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Paid by">
      {METHODS.map((m) => {
        const on = value === m.value;
        return (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(m.value)}
            className={`h-12 px-3 rounded-lg border text-base transition-colors ${
              on ? "border-blue-700 bg-blue-50 text-blue-900 font-medium ring-2 ring-blue-200" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

function TakePayment() {
  const params = useSearchParams();
  const { currentUser, isSuperAdmin, hasPermission, fetchWithAuth, loading: authLoading } = useAuth();
  const allowed = isSuperAdmin || hasPermission("payments:record");

  const [bills, setBills] = useState<Bill[] | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(params.get("bill"));

  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(todayInIndia());
  const [isDeposit, setIsDeposit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Money not for a bill
  const [other, setOther] = useState({ customerName: "", amount: 0, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", referenceNumber: "" });
  const [otherSaving, setOtherSaving] = useState(false);
  const [otherMsg, setOtherMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadBills = () =>
    fetchWithAuth("/api/bills")
      .then((r) => r.json())
      .then((d) => setBills(Array.isArray(d) ? d : []))
      .catch(() => setBills([]));

  const loadPayments = () =>
    fetchWithAuth("/api/finance/payments")
      .then((r) => r.json())
      .then((d) => Array.isArray(d) && setPayments(d))
      .catch(() => {});

  useEffect(() => {
    if (authLoading || !allowed) return;
    loadBills();
    loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, allowed]);

  const owing = useMemo(
    () =>
      (bills || [])
        .filter((b) => b.status !== "CANCELLED" && (b.balanceDue || 0) > 0.009)
        .sort((a, b) => (a.billDate || "").localeCompare(b.billDate || "")),
    [bills]
  );

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return owing.slice(0, 8);
    // Finished and cancelled bills cannot take money, so they are not offered
    return (bills || [])
      .filter((b) => !["CANCELLED", "CLOSED", "SETTLED", "PAID"].includes(String(b.status)))
      .filter((b) =>
        [b.billNumber, b.customerName, b.customerPhone].some((v) => v && String(v).toLowerCase().includes(q))
      )
      .slice(0, 12);
  }, [bills, owing, query]);

  const selected = useMemo(() => (bills || []).find((b) => b.id === selectedId) || null, [bills, selectedId]);

  const pick = (b: Bill) => {
    setSelectedId(b.id);
    setAmount(Math.max(0, Math.round((b.balanceDue || 0) * 100) / 100));
    setMethod("CASH");
    setReference("");
    setDate(todayInIndia());
    setIsDeposit(false);
    setError(null);
    setDone(null);
  };

  // When opened with ?bill=<id>, fill the amount once the bill has loaded.
  useEffect(() => {
    if (selected && amount === 0 && !done) setAmount(Math.max(0, Math.round((selected.balanceDue || 0) * 100) / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const save = async () => {
    if (!selected) return;
    if (!amount || amount <= 0) {
      setError("Type the amount the customer paid.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetchWithAuth(`/api/bills/${selected.id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          paymentType: isDeposit ? "SECURITY_DEPOSIT" : "RENTAL_PAYMENT",
          paymentMethod: method,
          paymentDate: date,
          referenceNumber: reference.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the payment. Please try again.");
      const left = data?.bill?.balanceDue;
      setDone(
        `Saved. ${formatINR(amount)} received from ${selected.customerName}.` +
          (typeof left === "number" ? (left > 0.009 ? ` Still to pay: ${formatINR(left)}.` : " Nothing more to pay.") : "")
      );
      await Promise.all([loadBills(), loadPayments()]);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveOther = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtherSaving(true);
    setOtherMsg(null);
    try {
      const res = await fetchWithAuth("/api/finance/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...other, notes: "" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save.");
      setOtherMsg({ ok: true, text: `Saved. ${formatINR(other.amount)} from ${other.customerName}.` });
      setOther({ customerName: "", amount: 0, paymentType: "RENTAL_PAYMENT", paymentMethod: "CASH", referenceNumber: "" });
      loadPayments();
    } catch (err: any) {
      setOtherMsg({ ok: false, text: err.message });
    } finally {
      setOtherSaving(false);
    }
  };

  if (authLoading) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;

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
        <p className="text-sm text-slate-600 mt-1">Find the bill, check the amount, choose how they paid, then save.</p>
      </div>

      {/* Step 1: find the bill */}
      {!selected && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">1. Which bill is this payment for?</h2>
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

          {bills === null ? (
            <p className="text-base text-slate-500">Loading bills…</p>
          ) : matches.length === 0 ? (
            <p className="text-base text-slate-600">{query ? "No bill found. Check the number or name." : "No bills have money to collect."}</p>
          ) : (
            <div>
              {!query && <p className="text-sm text-slate-500 mb-2">Bills with money to collect, oldest first</p>}
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {matches.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => pick(b)}
                      className="w-full flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-left hover:bg-blue-50 transition-colors"
                    >
                      <span className="font-mono text-sm text-slate-700 w-36">{b.billNumber}</span>
                      <span className="flex-1 min-w-40">
                        <span className="block text-base text-slate-900">{b.customerName}</span>
                        {b.customerPhone && <span className="block text-sm text-slate-500 tabular-nums">{b.customerPhone}</span>}
                      </span>
                      <span className="text-right">
                        <span className="block text-xs text-slate-500">To pay</span>
                        <span className={`block text-base tabular-nums font-medium ${(b.balanceDue || 0) > 0.009 ? "text-rose-700" : "text-slate-500"}`}>
                          {formatINR(b.balanceDue)}
                        </span>
                      </span>
                      <ChevronRight className="w-5 h-5 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Step 2 + 3: amount and how paid */}
      {selected && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm text-slate-500">Bill {selected.billNumber}</p>
              <p className="text-xl font-semibold text-slate-900">{selected.customerName}</p>
              {selected.customerPhone && <p className="text-base text-slate-600 tabular-nums">{selected.customerPhone}</p>}
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setDone(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              <X className="w-4 h-4" /> Choose another bill
            </button>
          </div>

          <dl className="grid grid-cols-3 gap-3">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <dt className="text-sm text-slate-500">Bill total</dt>
              <dd className="text-lg tabular-nums text-slate-900">{formatINR(selected.grandTotal)}</dd>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <dt className="text-sm text-slate-500">Already paid</dt>
              <dd className="text-lg tabular-nums text-slate-900">{formatINR((selected.amountPaid || 0) + (selected.advancePaid || 0))}</dd>
            </div>
            <div className={`rounded-lg border p-3 ${(selected.balanceDue || 0) > 0.009 ? "bg-rose-50 border-rose-200" : "bg-emerald-50 border-emerald-200"}`}>
              <dt className="text-sm text-slate-600">Balance to pay</dt>
              <dd className={`text-2xl font-semibold tabular-nums ${(selected.balanceDue || 0) > 0.009 ? "text-rose-700" : "text-emerald-700"}`}>
                {formatINR(selected.balanceDue)}
              </dd>
            </div>
          </dl>

          {done ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-base" role="status">
                <CheckCircle2 className="w-6 h-6 shrink-0 text-emerald-600" />
                <span>{done}</span>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setDone(null);
                    setQuery("");
                  }}
                  className="h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium"
                >
                  Take another payment
                </button>
                <a
                  href={`/api/documents/bill/${selected.id}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center h-11 px-5 rounded-lg border border-slate-300 text-slate-800 text-base hover:bg-slate-50"
                >
                  Print bill
                </a>
                <Link href={`/bills/${selected.id}`} className="inline-flex items-center h-11 px-5 rounded-lg border border-slate-300 text-slate-800 text-base hover:bg-slate-50">
                  Open bill
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="block text-base text-slate-800 mb-1.5">Amount received (₹)</span>
                  <NumberInput
                    min="0"
                    step="0.01"
                    value={amount || ""}
                    onChange={(e) => setAmount(Number(e.target.value) || 0)}
                    placeholder="0"
                    className="w-full h-14 bg-white border border-slate-300 rounded-lg px-4 text-2xl tabular-nums text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100"
                  />
                </label>
                <label className="block">
                  <span className="block text-base text-slate-800 mb-1.5">Date</span>
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} h-14`} />
                </label>
              </div>

              <div>
                <span className="block text-base text-slate-800 mb-1.5">Paid by</span>
                <MethodPicker value={method} onChange={setMethod} />
              </div>

              {method !== "CASH" && (
                <label className="block max-w-md">
                  <span className="block text-base text-slate-800 mb-1.5">
                    {method === "CHEQUE" ? "Cheque no." : "Transaction no. (UTR)"} <span className="text-slate-500 text-sm">if you have it</span>
                  </span>
                  <input value={reference} onChange={(e) => setReference(e.target.value)} className={`${inputCls} font-mono`} />
                </label>
              )}

              <label className="inline-flex items-center gap-2.5 text-base text-slate-700 cursor-pointer">
                <input type="checkbox" className="w-5 h-5 accent-blue-700" checked={isDeposit} onChange={(e) => setIsDeposit(e.target.checked)} />
                This is a deposit we will give back later
              </label>

              {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-base">{error}</div>}

              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 h-14 w-full sm:w-auto px-8 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-lg font-medium disabled:opacity-60"
              >
                {saving && <Loader2 className="w-5 h-5 animate-spin" />}
                {saving ? "Saving…" : `Save payment${amount > 0 ? ` of ${formatINR(amount)}` : ""}`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Recent payments */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <h2 className="px-5 pt-4 pb-3 text-lg font-semibold text-slate-900">Recent payments</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-y border-slate-200 [&_th]:font-medium">
                <th className="py-3 px-5">Receipt no.</th>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">For</th>
                <th className="py-3 px-3">Paid by</th>
                <th className="py-3 px-5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-base text-slate-500">
                    No payments yet.
                  </td>
                </tr>
              ) : (
                payments.slice(0, 25).map((p) => (
                  <tr key={p.id} className={p.isReversed ? "text-slate-400 line-through" : "hover:bg-slate-50"}>
                    <td className="py-3 px-5 font-mono text-slate-700">{p.paymentNumber}</td>
                    <td className="py-3 px-3 tabular-nums text-slate-700">{p.paymentDate}</td>
                    <td className="py-3 px-3 text-slate-900">{p.customerName}</td>
                    <td className="py-3 px-3 text-slate-700">{TYPE_LABEL[p.paymentType] || p.paymentType}</td>
                    <td className="py-3 px-3 text-slate-700">
                      {METHOD_LABEL[p.paymentMethod] || p.paymentMethod}
                      {p.referenceNumber && <span className="block text-xs text-slate-500 font-mono">{p.referenceNumber}</span>}
                    </td>
                    <td className="py-3 px-5 text-right tabular-nums text-slate-900">{formatINR(p.amount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Money not for a bill */}
      <details className="group bg-white rounded-xl border border-slate-200">
        <summary className="cursor-pointer list-none flex items-center justify-between px-5 py-4 text-base text-slate-800">
          Money not for a bill
          <ChevronRight className="w-5 h-5 text-slate-400 transition-transform group-open:rotate-90" />
        </summary>
        <form onSubmit={saveOther} className="px-5 pb-5 space-y-4 border-t border-slate-100 pt-4">
          <p className="text-sm text-slate-600">Use this only when the money is not for any bill. For a bill, use the steps above.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="block text-base text-slate-800 mb-1.5">Customer name</span>
              <input required value={other.customerName} onChange={(e) => setOther({ ...other, customerName: e.target.value })} className={inputCls} />
            </label>
            <label className="block">
              <span className="block text-base text-slate-800 mb-1.5">Amount (₹)</span>
              <NumberInput
                required
                min="0"
                step="0.01"
                value={other.amount || ""}
                onChange={(e) => setOther({ ...other, amount: Number(e.target.value) || 0 })}
                className={`${inputCls} tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-base text-slate-800 mb-1.5">What for</span>
              <select value={other.paymentType} onChange={(e) => setOther({ ...other, paymentType: e.target.value })} className={inputCls}>
                <option value="RENTAL_PAYMENT">Payment</option>
                <option value="ADVANCE">Advance</option>
                <option value="SECURITY_DEPOSIT">Deposit (to return)</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-base text-slate-800 mb-1.5">Paid by</span>
              <select value={other.paymentMethod} onChange={(e) => setOther({ ...other, paymentMethod: e.target.value })} className={inputCls}>
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block sm:col-span-2 max-w-md">
              <span className="block text-base text-slate-800 mb-1.5">Transaction or cheque no. (if any)</span>
              <input value={other.referenceNumber} onChange={(e) => setOther({ ...other, referenceNumber: e.target.value })} className={`${inputCls} font-mono`} />
            </label>
          </div>
          {otherMsg && (
            <div className={`p-3 rounded-lg border text-base ${otherMsg.ok ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-rose-50 border-rose-200 text-rose-800"}`}>
              {otherMsg.text}
            </div>
          )}
          <button type="submit" disabled={otherSaving} className="h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-base font-medium disabled:opacity-60">
            {otherSaving ? "Saving…" : "Save"}
          </button>
        </form>
      </details>
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-base text-slate-500">Loading…</div>}>
      <TakePayment />
    </Suspense>
  );
}
