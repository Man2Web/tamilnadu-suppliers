"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BellRing, CreditCard, FileText, IndianRupee, Loader2, Search, Users } from "lucide-react";
import type { Bill, Company } from "@/lib/types";
import { formatINR } from "@/lib/calculations/financial";
import { useAuth } from "@/lib/auth/AuthContext";
import { billReminderText, dateText, whatsAppLink } from "@/lib/books/statement";
import { formatDate } from "@/components/makebill/shared";
import DownloadExcel from "@/components/ui/DownloadExcel";

/** India date (YYYY-MM-DD) of a saved time. */
const indiaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

/** Whole days from date a to date b (both YYYY-MM-DD). */
function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86400000)) : 0;
}

interface CustomerGroup {
  key: string;
  name: string;
  phone?: string | null;
  bills: Bill[];
  oldestDate: string;
  grand: number;
  paid: number;
  balance: number;
}

export default function PendingBillsPage() {
  const { isSuperAdmin, hasPermission } = useAuth();
  const canRecordPayment = isSuperAdmin || hasPermission("payments:record");
  const canRemind = isSuperAdmin || hasPermission("payments:record") || hasPermission("bills:view");
  const canSeeStatement = isSuperAdmin || (hasPermission("customers:view") && hasPermission("bills:view"));
  const [today] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()));
  const [bills, setBills] = useState<Bill[] | null>(null);
  // Goods are back (or the bill is finished) but the security deposit is still with the shop
  const [depositBills, setDepositBills] = useState<Bill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [byCustomer, setByCustomer] = useState(false);
  // Payment reminders: billId -> last time a reminder was sent on WhatsApp
  const [reminders, setReminders] = useState<Record<string, string>>({});
  const [reminderError, setReminderError] = useState<Record<string, string>>({});
  const [companies, setCompanies] = useState<Company[]>([]);

  useEffect(() => {
    let ignore = false;
    fetch("/api/bills", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Could not load bills.");
        if (ignore) return;
        const all: Bill[] = Array.isArray(data) ? data : [];
        setBills(all.filter((b) => b.status !== "CANCELLED" && b.status !== "DRAFT" && Number(b.balanceDue || 0) > 0.005));
        setDepositBills(
          all
            .filter(
              (b) =>
                ["PENDING_SETTLEMENT", "RETURN_INSPECTION", "CLOSED", "SETTLED", "PAID"].includes(String(b.status)) &&
                Number(b.securityDepositHeld || 0) > 0.005
            )
            .sort((a, b) => String(a.billDate).localeCompare(String(b.billDate)))
        );
      })
      .catch((e: Error) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, []);

  // Company name and phone for the reminder text, when a bill has no company details saved on it
  useEffect(() => {
    let ignore = false;
    fetch("/api/companies", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => !ignore && Array.isArray(data) && setCompanies(data))
      .catch(() => undefined);
    return () => {
      ignore = true;
    };
  }, []);

  // When each bill was last reminded: one request per 100 bills, not one per row
  useEffect(() => {
    if (!bills || bills.length === 0 || !canRemind) return;
    let ignore = false;
    const ids = bills.map((b) => b.id);
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    Promise.all(
      chunks.map((chunk) =>
        fetch(`/api/bills/reminders?ids=${encodeURIComponent(chunk.join(","))}`, { credentials: "include", cache: "no-store" })
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => (data?.reminders || {}) as Record<string, string>)
          .catch(() => ({}) as Record<string, string>)
      )
    ).then((parts) => {
      if (!ignore) setReminders(Object.assign({}, ...parts));
    });
    return () => {
      ignore = true;
    };
  }, [bills, canRemind]);

  const reminderLinkFor = (b: Bill): string | null => {
    const company = companies.find((c) => c.id === b.companyId);
    return whatsAppLink(
      billReminderText({
        customerName: b.customerName,
        balance: Number(b.balanceDue || 0),
        billNumber: b.billNumber,
        billDate: b.billDate,
        companyName: b.companySnapshot?.name || company?.name,
        companyPhone: b.companySnapshot?.phone || company?.phone,
      }),
      b.customerPhone
    );
  };

  // WhatsApp opens from the link itself; this saves the reminder in the bill history
  const saveReminder = async (billId: string) => {
    setReminderError((prev) => {
      const next = { ...prev };
      delete next[billId];
      return next;
    });
    try {
      const res = await fetch(`/api/bills/${encodeURIComponent(billId)}/reminder`, { method: "POST", credentials: "include", keepalive: true });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The reminder was not saved.");
      setReminders((prev) => ({ ...prev, [billId]: data.remindedAt || new Date().toISOString() }));
    } catch (e) {
      setReminderError((prev) => ({ ...prev, [billId]: e instanceof Error ? e.message : "The reminder was not saved." }));
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bills || [])
      .filter((b) => !q || `${b.billNumber} ${b.customerName} ${b.customerPhone || ""}`.toLowerCase().includes(q))
      .sort((a, b) => String(a.billDate).localeCompare(String(b.billDate)) || String(a.billNumber).localeCompare(String(b.billNumber)));
  }, [bills, search]);

  const totals = useMemo(
    () =>
      filtered.reduce(
        (acc, b) => {
          acc.grand += Number(b.grandTotal || 0);
          acc.paid += Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
          acc.balance += Number(b.balanceDue || 0);
          return acc;
        },
        { grand: 0, paid: 0, balance: 0 }
      ),
    [filtered]
  );

  const groups = useMemo(() => {
    const map = new Map<string, CustomerGroup>();
    for (const b of filtered) {
      const key = b.customerId || b.customerName;
      const g = map.get(key) || { key, name: b.customerName, phone: b.customerPhone, bills: [], oldestDate: b.billDate, grand: 0, paid: 0, balance: 0 };
      g.bills.push(b);
      if (String(b.billDate) < g.oldestDate) g.oldestDate = b.billDate;
      g.grand += Number(b.grandTotal || 0);
      g.paid += Number(b.amountPaid || 0) + Number(b.advancePaid || 0);
      g.balance += Number(b.balanceDue || 0);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance);
  }, [filtered]);

  const ageClass = (days: number) => (days > 60 ? "text-rose-700 font-semibold" : days > 30 ? "text-amber-700 font-semibold" : "text-slate-700");

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
          <IndianRupee className="w-5 h-5 text-rose-600" />
          Money to collect
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Bills where money is still to be collected, oldest first. Deposits to give back are listed at the bottom.
        </p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by bill no., customer or phone"
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
          <input type="checkbox" checked={byCustomer} onChange={(e) => setByCustomer(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
          <Users className="w-4 h-4 text-slate-500" /> Group by customer
        </label>
        <DownloadExcel
          file={`Money to collect ${formatDate(today)}`}
          disabled={!filtered.length}
          sheets={() => [
            {
              name: "Bill by bill",
              about: [`As of ${formatDate(today)}`],
              rows: filtered,
              columns: [
                { label: "Bill no.", value: (b: Bill) => b.billNumber },
                { label: "Bill date", type: "date", value: (b: Bill) => b.billDate },
                { label: "Customer", width: 30, value: (b: Bill) => b.customerName },
                { label: "Phone", width: 14, value: (b: Bill) => b.customerPhone },
                { label: "Company", width: 26, value: (b: Bill) => b.companySnapshot?.displayName || b.companySnapshot?.name },
                { label: "Days", type: "number", total: false, width: 8, value: (b: Bill) => daysBetween(b.billDate, today) },
                { label: "Bill total", type: "money", value: (b: Bill) => b.grandTotal },
                { label: "Received", type: "money", value: (b: Bill) => Number(b.amountPaid || 0) + Number(b.advancePaid || 0) },
                { label: "To collect", type: "money", value: (b: Bill) => b.balanceDue },
              ],
            },
            {
              name: "Customer by customer",
              about: [`As of ${formatDate(today)}`],
              rows: groups,
              columns: [
                { label: "Customer", width: 30, value: (g: CustomerGroup) => g.name },
                { label: "Phone", width: 14, value: (g: CustomerGroup) => g.phone },
                { label: "Bills", type: "number", total: true, width: 8, value: (g: CustomerGroup) => g.bills.length },
                { label: "Oldest bill", type: "date", value: (g: CustomerGroup) => g.oldestDate },
                { label: "Bill value", type: "money", value: (g: CustomerGroup) => g.grand },
                { label: "Received", type: "money", value: (g: CustomerGroup) => g.paid },
                { label: "To collect", type: "money", value: (g: CustomerGroup) => g.balance },
              ],
            },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Bills</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{filtered.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Bill value</div>
          <div className="text-lg font-semibold text-slate-900 font-mono">{formatINR(totals.grand)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-slate-500 font-semibold">Received</div>
          <div className="text-lg font-semibold text-emerald-700 font-mono">{formatINR(totals.paid)}</div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-3 bg-rose-50/40">
          <div className="text-rose-700 font-semibold">To collect</div>
          <div className="text-lg font-semibold text-rose-700 font-mono">{formatINR(totals.balance)}</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-rose-700 text-xs">{error}</div>
        ) : !bills ? (
          <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs">
            {bills.length === 0 ? "No money pending on any bill." : "No pending bills match your search."}
          </div>
        ) : byCustomer ? (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3 text-right">Bills</th>
                  <th className="py-2.5 px-3">Oldest bill</th>
                  <th className="py-2.5 px-3 text-right">Bill value</th>
                  <th className="py-2.5 px-3 text-right">Received</th>
                  <th className="py-2.5 px-3 text-right">To collect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groups.map((g) => {
                  const days = daysBetween(g.oldestDate, today);
                  return (
                    <tr key={g.key} className="hover:bg-slate-50/60 align-top">
                      <td className="card-title py-2 px-3">
                        <div className="font-semibold text-slate-800">{g.name}</div>
                        {canSeeStatement && g.bills[0]?.customerId && (
                          <Link
                            href={`/customers/${g.bills[0].customerId}/statement`}
                            className="inline-flex items-center gap-1 text-2xs font-semibold text-blue-700 hover:underline"
                          >
                            <FileText className="w-3 h-3" /> Statement
                          </Link>
                        )}
                        <div className="flex flex-wrap gap-1 mt-1">
                          {g.bills.map((b) => (
                            <Link key={b.id} href={`/bills/${b.id}`} className="doc-no font-mono text-2xs px-1.5 py-0.5 rounded border border-slate-200 text-indigo-700 hover:bg-indigo-50">
                              {b.billNumber}
                            </Link>
                          ))}
                        </div>
                      </td>
                      <td data-label="Phone" className="py-2 px-3 font-mono">{g.phone || "—"}</td>
                      <td data-label="Bills" className="py-2 px-3 text-right font-mono">{g.bills.length}</td>
                      <td data-label="Oldest bill" className="py-2 px-3 font-mono whitespace-nowrap">
                        {g.oldestDate} <span className={ageClass(days)}>({days}d)</span>
                      </td>
                      <td data-label="Bill value" className="py-2 px-3 text-right font-mono">{formatINR(g.grand)}</td>
                      <td data-label="Received" className="py-2 px-3 text-right font-mono text-emerald-700">{formatINR(g.paid)}</td>
                      <td data-label="To collect" className="card-side py-2 px-3 text-right font-mono text-rose-700 font-semibold">{formatINR(g.balance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-xs text-left">
              <thead className="bg-slate-50 text-2xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Bill No.</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3">Bill date</th>
                  <th className="py-2.5 px-3 text-right">Days</th>
                  <th className="py-2.5 px-3 text-right">Grand total</th>
                  <th className="py-2.5 px-3 text-right">Paid</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((b) => {
                  const days = daysBetween(b.billDate, today);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td data-label="Bill No." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                        <Link href={`/bills/${b.id}`} className="doc-no text-indigo-700 hover:underline">
                          {b.billNumber}
                        </Link>
                      </td>
                      <td className="card-title py-2 px-3 font-semibold text-slate-800">{b.customerName}</td>
                      <td data-label="Phone" className="py-2 px-3 font-mono">{b.customerPhone || "—"}</td>
                      <td data-label="Bill date" className="py-2 px-3 whitespace-nowrap">{formatDate(b.billDate)}</td>
                      <td data-label="Days" className={`py-2 px-3 text-right font-mono ${ageClass(days)}`}>{days}</td>
                      <td data-label="Grand total" className="py-2 px-3 text-right font-mono">{formatINR(Number(b.grandTotal || 0))}</td>
                      <td data-label="Paid" className="py-2 px-3 text-right font-mono text-emerald-700">{formatINR(Number(b.amountPaid || 0) + Number(b.advancePaid || 0))}</td>
                      <td data-label="Balance" className="card-side py-2 px-3 text-right font-mono text-rose-700 font-semibold">{formatINR(Number(b.balanceDue || 0))}</td>
                      <td className="card-actions py-2 px-3 text-right whitespace-nowrap align-top">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {canRemind &&
                            (() => {
                              const link = reminderLinkFor(b);
                              return link ? (
                                <a
                                  href={link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => saveReminder(b.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold"
                                >
                                  <BellRing className="w-3.5 h-3.5" /> Remind on WhatsApp
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  disabled
                                  title="Add the customer's phone number on the bill to send a reminder"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 font-semibold cursor-not-allowed"
                                >
                                  <BellRing className="w-3.5 h-3.5" /> No phone number
                                </button>
                              );
                            })()}
                          {canRecordPayment && (
                            <Link
                              href={`/bills/${b.id}#payments`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                            >
                              <CreditCard className="w-3.5 h-3.5" /> Take payment
                            </Link>
                          )}
                        </div>
                        {canRemind && reminders[b.id] && (
                          <div className="mt-1 text-2xs text-slate-500">Reminded on {dateText(indiaDay(reminders[b.id]))}</div>
                        )}
                        {reminderError[b.id] && <div className="mt-1 text-2xs text-rose-700 whitespace-normal">{reminderError[b.id]}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Deposits to give back: goods are back, the customer's security deposit is still held */}
      {depositBills.length > 0 && (
        <section className="bg-white border border-amber-200 rounded-xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-amber-200 bg-amber-50/60">
            <h2 className="text-base font-semibold text-slate-900">Deposits to give back</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              The goods are back on these bills. Give the security deposit back to the customer: open the bill and press Give deposit back.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="cards cards-tab w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Bill no.</th>
                  <th className="py-2.5 px-3 font-medium">Customer</th>
                  <th className="py-2.5 px-3 font-medium">Phone</th>
                  <th className="py-2.5 px-3 font-medium text-right">Deposit held</th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {depositBills.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/60">
                    <td data-label="Bill no." className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                      <Link href={`/bills/${b.id}`} className="doc-no text-indigo-700 hover:underline">
                        {b.billNumber}
                      </Link>
                    </td>
                    <td className="card-title py-2 px-3 text-slate-800">{b.customerName}</td>
                    <td data-label="Phone" className="py-2 px-3 font-mono">{b.customerPhone || "—"}</td>
                    <td data-label="Deposit held" className="card-side py-2 px-3 text-right font-mono font-semibold text-amber-800">{formatINR(Number(b.securityDepositHeld || 0))}</td>
                    <td className="card-actions py-2 px-3 text-right whitespace-nowrap">
                      {canRecordPayment && (
                        <Link
                          href={`/bills/${b.id}#payments`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 font-semibold"
                        >
                          Give deposit back
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
