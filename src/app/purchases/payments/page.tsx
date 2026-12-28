"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { enterMovesToNextField } from "@/lib/utils/formKeys";
import { paidThroughLabel } from "@/lib/books/expenseCategories";
import { vendorKey, type Payables } from "@/lib/books/payables";
import type { PaidThrough, Purchase, Vendor, VendorPayment } from "@/lib/types/modules";
import { Dialog, OwnerOnly, PaidThroughPicker, dateLabel, fieldCls, labelCls, primaryBtn, rupees, secondaryBtn, todayInIndia } from "@/components/books/ui";
import DownloadExcel from "@/components/ui/DownloadExcel";
import { usePeriod } from "@/components/books/Period";

// ============================================================================
// Payments made (Zoho Books style): money paid to vendors, and what we still
// owe each of them. A payment can be for one purchase, or for the vendor in
// general (then it clears their oldest purchases first).
// ============================================================================

interface Data {
  purchases: Purchase[];
  payments: VendorPayment[];
  payables: Payables;
}

type Owing = Payables["vendors"][number];

interface FormState {
  vendor: string; // vendor key
  purchaseId: string;
  amount: number | "";
  amountTouched: boolean;
  paymentDate: string;
  paidThrough: PaidThrough;
  reference: string;
  notes: string;
}

const blankForm = (): FormState => ({
  vendor: "",
  purchaseId: "",
  amount: "",
  amountTouched: false,
  paymentDate: todayInIndia(),
  paidThrough: "CASH",
  reference: "",
  notes: "",
});

function PaymentsMadeScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const dates = usePeriod("all", ["all", "month", "last-month", "year", "last-year", "custom"]);
  const [data, setData] = useState<Data | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pRes, vRes] = await Promise.all([
        fetch("/api/vendor-payments", { credentials: "include", cache: "no-store" }),
        fetch("/api/vendors", { credentials: "include" }),
      ]);
      const pData = await pRes.json().catch(() => null);
      if (!pRes.ok) throw new Error(pData?.error || "Could not load payments made.");
      setData(pData as Data);
      const vData = await vRes.json().catch(() => []);
      setVendors(Array.isArray(vData) ? vData : []);
      setLoadError(null);
      return pData as Data;
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load payments made.");
      return null;
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Everyone we can pay: the vendor list plus any vendor named on a purchase.
  const vendorOptions = useMemo(() => {
    const map = new Map<string, { key: string; vendorId: string | null; name: string; balance: number }>();
    for (const v of vendors) {
      if (!v.isActive) continue;
      map.set(vendorKey(v.id, v.name), { key: vendorKey(v.id, v.name), vendorId: v.id, name: v.name, balance: 0 });
    }
    for (const b of data?.payables.vendors || []) {
      map.set(b.key, { key: b.key, vendorId: b.vendorId, name: b.name, balance: b.balance });
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  }, [vendors, data]);

  const unpaidFor = useCallback(
    (key: string) =>
      (data?.purchases || [])
        .filter((p) => vendorKey(p.vendorId, p.vendorName) === key && (data?.payables.purchases[p.id]?.balance || 0) > 0.005)
        .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)),
    [data]
  );

  const balanceOf = (key: string) => data?.payables.vendors.find((v) => v.key === key)?.balance || 0;
  const purchaseBalance = (id: string) => data?.payables.purchases[id]?.balance || 0;

  const openFor = useCallback(
    (opts: { vendor?: string; purchaseId?: string }, d: Data | null = data) => {
      setFormError(null);
      setNotice(null);
      const f = blankForm();
      if (opts.purchaseId && d) {
        const p = d.purchases.find((x) => x.id === opts.purchaseId);
        if (p) {
          f.vendor = vendorKey(p.vendorId, p.vendorName);
          f.purchaseId = p.id;
          const left = d.payables.purchases[p.id]?.balance || 0;
          if (left > 0) f.amount = left;
        }
      } else if (opts.vendor) {
        f.vendor = opts.vendor;
        const owed = d?.payables.vendors.find((v) => v.key === opts.vendor)?.balance || 0;
        if (owed > 0) f.amount = owed;
      }
      setForm(f);
    },
    [data]
  );

  // Opened from the sidebar "+", a purchase's "Pay" button, or the Expenses warning (?vendor=<key>).
  const wantNew = params.get("new");
  const wantPurchase = params.get("purchase");
  const wantVendor = params.get("vendor");
  useEffect(() => {
    if (!data || (!wantNew && !wantPurchase && !wantVendor)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    openFor({ purchaseId: wantPurchase || undefined, vendor: wantVendor || undefined }, data);
    router.replace("/purchases/payments");
  }, [data, wantNew, wantPurchase, wantVendor, openFor, router]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  const chooseVendor = (key: string) =>
    setForm((f) => {
      if (!f) return f;
      const owed = balanceOf(key);
      return { ...f, vendor: key, purchaseId: "", amount: f.amountTouched ? f.amount : owed > 0 ? owed : "" };
    });
  const choosePurchase = (id: string) =>
    setForm((f) => {
      if (!f) return f;
      const left = id ? purchaseBalance(id) : balanceOf(f.vendor);
      return { ...f, purchaseId: id, amount: f.amountTouched ? f.amount : left > 0 ? left : "" };
    });

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!form) return;
    setFormError(null);
    const vendor = vendorOptions.find((v) => v.key === form.vendor);
    if (!vendor) return setFormError("Choose the vendor you paid.");
    if (form.amount === "" || Number(form.amount) <= 0) return setFormError("Type the amount paid.");
    setSaving(true);
    try {
      const res = await fetch("/api/vendor-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          vendorId: vendor.vendorId,
          vendorName: vendor.name,
          purchaseId: form.purchaseId || null,
          amount: Number(form.amount),
          paymentDate: form.paymentDate,
          paidThrough: form.paidThrough,
          reference: form.reference,
          notes: form.notes,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not save the payment.");
      setNotice(`${body.paymentNumber} saved: ${rupees(body.amount)} paid to ${body.vendorName}`);
      setForm(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the payment.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: VendorPayment) => {
    if (!window.confirm(`Delete ${p.paymentNumber} (${rupees(p.amount)} to ${p.vendorName})? This cannot be undone.`)) return;
    setDeletingId(p.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/vendor-payments/${p.id}`, { method: "DELETE", credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not delete the payment.");
      setNotice(`${p.paymentNumber} deleted`);
      await load();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not delete the payment.");
    } finally {
      setDeletingId(null);
    }
  };

  const purchaseNo = (id?: string | null) => (id ? data?.purchases.find((p) => p.id === id)?.purchaseNumber : null);
  const thisMonth = todayInIndia().slice(0, 7);
  const paidThisMonth = (data?.payments || []).filter((p) => p.paymentDate.slice(0, 7) === thisMonth).reduce((s, p) => s + p.amount, 0);
  const owing = (data?.payables.vendors || []).filter((v) => Math.abs(v.balance) > 0.005 || v.purchaseCount > 0);
  const formVendorUnpaid = form?.vendor ? unpaidFor(form.vendor) : [];
  const formVendorOwed = form?.vendor ? balanceOf(form.vendor) : 0;
  const paidShown = (data?.payments || []).filter((p) => dates.covers(p.paymentDate));

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Payments made</h1>
          <p className="mt-1 text-base text-slate-500">Money paid to vendors, and what we still owe them</p>
        </div>
        <button type="button" onClick={() => openFor({})} className={primaryBtn}>
          <Plus className="w-4 h-4" strokeWidth={2} />
          Record payment
        </button>
      </header>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-800">{notice}</div>}
      {loadError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{loadError}</div>}

      {!data && !loadError && <p className="py-12 text-center text-base text-slate-500">Loading…</p>}

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 px-5 py-4">
              <p className="text-sm text-slate-500">We owe vendors</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(data.payables.totalOwed, 0)}</p>
              <p className="mt-1 text-sm text-slate-500">
                {data.payables.vendorsOwed} {data.payables.vendorsOwed === 1 ? "vendor" : "vendors"}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-5 py-4">
              <p className="text-sm text-slate-500">Paid this month</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{rupees(paidThisMonth, 0)}</p>
              <p className="mt-1 text-sm text-slate-500">To all vendors</p>
            </div>
          </div>

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
            <div className="px-5 pt-5 pb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-slate-900">What we owe each vendor</h2>
              <Link href="/purchases" className="text-sm text-blue-700 hover:underline">
                Purchase entry
              </Link>
            </div>
            {owing.length === 0 ? (
              <p className="px-5 pb-8 text-base text-slate-500">No purchases from vendors yet</p>
            ) : (
              <table className="cards w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-y border-slate-200">
                    <th className="py-3 px-4 font-medium">Vendor</th>
                    <th className="py-3 px-4 font-medium text-right">Bought</th>
                    <th className="py-3 px-4 font-medium text-right">Paid</th>
                    <th className="py-3 px-4 font-medium text-right">We owe</th>
                    <th className="py-3 px-4 font-medium">Oldest unpaid</th>
                    <th className="py-3 px-4" />
                  </tr>
                </thead>
                <tbody>
                  {owing.map((v) => (
                    <tr key={v.key} className="border-b border-slate-100 last:border-b-0">
                      <td className="card-title py-3 px-4 text-slate-900">
                        {v.name}
                        <span className="block text-xs text-slate-500">
                          {v.purchaseCount} {v.purchaseCount === 1 ? "purchase" : "purchases"}
                          {v.unpaidCount > 0 ? `, ${v.unpaidCount} not fully paid` : ""}
                        </span>
                      </td>
                      <td data-label="Bought" className="py-3 px-4 text-right tabular-nums text-slate-700">{rupees(v.purchased)}</td>
                      <td data-label="Paid" className="py-3 px-4 text-right tabular-nums text-slate-700">{rupees(v.paid)}</td>
                      <td data-label="We owe" className="card-side py-3 px-4 text-right tabular-nums font-medium">
                        {v.balance > 0.005 ? (
                          <span className="text-rose-700">{rupees(v.balance)}</span>
                        ) : v.balance < -0.005 ? (
                          <span className="text-slate-600">Paid {rupees(-v.balance)} ahead</span>
                        ) : (
                          <span className="text-emerald-700">Nothing</span>
                        )}
                      </td>
                      <td data-label="Oldest unpaid" className="py-3 px-4 text-slate-700">{v.oldestUnpaidDate ? dateLabel(v.oldestUnpaidDate) : "—"}</td>
                      <td className="card-actions py-3 px-4 text-right">
                        {v.balance > 0.005 && (
                          <button type="button" onClick={() => openFor({ vendor: v.key })} className={`${secondaryBtn} h-9`}>
                            Pay
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
            <div className="px-5 pt-5 pb-3 flex flex-wrap items-center gap-3">
              <h2 className="mr-auto text-[15px] font-semibold text-slate-900">
                Payments made{paidShown.length > 0 && <span className="font-normal text-slate-500"> · {rupees(paidShown.reduce((s, p) => s + p.amount, 0))}</span>}
              </h2>
              {dates.picker}
              <DownloadExcel
                file={`Payments made ${dates.label}`}
                disabled={!paidShown.length}
                sheets={() => [
                  {
                    name: "Payments made",
                    about: [dates.label],
                    rows: paidShown,
                    columns: [
                      { label: "Payment no.", value: (p: VendorPayment) => p.paymentNumber },
                      { label: "Date", type: "date", value: (p: VendorPayment) => p.paymentDate },
                      { label: "Vendor", width: 28, value: (p: VendorPayment) => p.vendorName },
                      { label: "For purchase", value: (p: VendorPayment) => purchaseNo(p.purchaseId) || "Oldest first" },
                      { label: "Paid by", width: 14, value: (p: VendorPayment) => paidThroughLabel(p.paidThrough) },
                      { label: "Reference", value: (p: VendorPayment) => p.reference },
                      { label: "Amount", type: "money", value: (p: VendorPayment) => p.amount },
                      { label: "Note", width: 30, value: (p: VendorPayment) => p.notes },
                    ],
                  },
                  {
                    name: "What we owe vendors",
                    about: ["As of today"],
                    rows: owing,
                    columns: [
                      { label: "Vendor", width: 28, value: (v: Owing) => v.name },
                      { label: "Bought", type: "money", value: (v: Owing) => v.purchased },
                      { label: "Paid", type: "money", value: (v: Owing) => v.paid },
                      { label: "We owe", type: "money", value: (v: Owing) => v.balance },
                      { label: "Oldest unpaid", type: "date", value: (v: Owing) => v.oldestUnpaidDate },
                    ],
                  },
                ]}
              />
            </div>
            {paidShown.length === 0 ? (
              <p className="px-5 pb-8 text-base text-slate-500">{data.payments.length === 0 ? "No payments recorded yet" : "No payments in these dates"}</p>
            ) : (
              <table className="cards w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-y border-slate-200">
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Vendor</th>
                    <th className="py-3 px-4 font-medium">For</th>
                    <th className="py-3 px-4 font-medium">Paid by</th>
                    <th className="py-3 px-4 font-medium">Ref. no.</th>
                    <th className="py-3 px-4 font-medium text-right">Amount</th>
                    <th className="py-3 px-4" />
                  </tr>
                </thead>
                <tbody>
                  {paidShown.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100 last:border-b-0">
                      <td data-label="Date" className="py-3 px-4 whitespace-nowrap text-slate-900">
                        {dateLabel(p.paymentDate)}
                        <span className="block text-xs text-slate-500">{p.paymentNumber}</span>
                      </td>
                      <td className="card-title py-3 px-4 text-slate-900">{p.vendorName}</td>
                      <td data-label="For" className="py-3 px-4 text-slate-700">
                        {purchaseNo(p.purchaseId) ? (
                          <Link href={`/purchases?open=${p.purchaseId}`} className="text-blue-700 hover:underline">
                            {purchaseNo(p.purchaseId)}
                          </Link>
                        ) : (
                          "Oldest purchases first"
                        )}
                        {p.notes && <span className="block text-xs text-slate-500 truncate max-w-64">{p.notes}</span>}
                      </td>
                      <td data-label="Paid by" className="py-3 px-4 text-slate-700">{paidThroughLabel(p.paidThrough)}</td>
                      <td data-label="Ref. no." className="py-3 px-4 text-slate-700">{p.reference || "—"}</td>
                      <td data-label="Amount" className="card-side py-3 px-4 text-right font-medium text-slate-900 tabular-nums">{rupees(p.amount)}</td>
                      <td className="card-actions py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => remove(p)}
                          disabled={deletingId === p.id}
                          aria-label={`Delete ${p.paymentNumber}`}
                          title="Delete payment"
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {deletingId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" strokeWidth={1.5} />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      {form && (
        <Dialog
          title="Record payment to vendor"
          labelId="vp-form-title"
          onClose={() => setForm(null)}
          onSubmit={save}
          onKeyDown={enterMovesToNextField}
          footer={
            <>
              <button type="button" onClick={() => setForm(null)} className={secondaryBtn}>
                Cancel
              </button>
              <button type="submit" disabled={saving} className={primaryBtn}>
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? "Saving…" : "Save payment"}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor="vp-vendor">
                Vendor
              </label>
              <select id="vp-vendor" autoFocus={!form.vendor} value={form.vendor} onChange={(e) => chooseVendor(e.target.value)} className={fieldCls}>
                <option value="">Choose…</option>
                {vendorOptions.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.name}
                    {v.balance > 0.005 ? ` (we owe ${rupees(v.balance, 0)})` : ""}
                  </option>
                ))}
              </select>
              {vendorOptions.length === 0 && (
                <p className="mt-1 text-sm text-slate-500">
                  No vendors yet. Add one in the <Link href="/vendors" className="text-blue-700 hover:underline">Vendor list</Link>.
                </p>
              )}
            </div>
            {form.vendor && (
              <div className="sm:col-span-2">
                <label className={labelCls} htmlFor="vp-purchase">
                  For which purchase
                </label>
                <select id="vp-purchase" value={form.purchaseId} onChange={(e) => choosePurchase(e.target.value)} className={fieldCls}>
                  <option value="">Oldest unpaid purchases first</option>
                  {formVendorUnpaid.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.purchaseNumber} · {dateLabel(p.purchaseDate)} · {rupees(purchaseBalance(p.id))} left
                    </option>
                  ))}
                  {form.purchaseId && !formVendorUnpaid.some((p) => p.id === form.purchaseId) && (
                    <option value={form.purchaseId}>{purchaseNo(form.purchaseId) || "This purchase"}</option>
                  )}
                </select>
                <p className="mt-1 text-sm text-slate-500">
                  {formVendorOwed > 0.005 ? `We owe this vendor ${rupees(formVendorOwed)} in all.` : "We do not owe this vendor anything now. The payment will count as paid ahead."}
                </p>
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="vp-amount">
                Amount paid (₹)
              </label>
              <NumberInput
                id="vp-amount"
                autoFocus={Boolean(form.vendor)}
                min="0"
                step="0.01"
                value={form.amount}
                placeholder="0.00"
                onChange={(e) =>
                  setForm((f) => (f ? { ...f, amountTouched: true, amount: e.target.value === "" ? "" : Math.max(0, Number(e.target.value) || 0) } : f))
                }
                className={`${fieldCls} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="vp-date">
                Date
              </label>
              <input id="vp-date" type="date" value={form.paymentDate} max={todayInIndia()} onChange={(e) => set("paymentDate", e.target.value)} className={fieldCls} />
            </div>
            <div className="sm:col-span-2">
              <span className={labelCls}>Paid by</span>
              <PaidThroughPicker name="vp-paid-through" value={form.paidThrough} onChange={(v) => set("paidThrough", v)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="vp-ref">
                Cheque or UPI ref. no. <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="vp-ref" value={form.reference} maxLength={100} onChange={(e) => set("reference", e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="vp-notes">
                Note <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="vp-notes" value={form.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} className={fieldCls} />
            </div>
            {formError && (
              <div role="alert" className="sm:col-span-2 rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-base text-rose-800">
                {formError}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}

export default function PaymentsMadePage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<div className="py-16 text-center text-base text-slate-500">Loading…</div>}>
        <PaymentsMadeScreen />
      </Suspense>
    </OwnerOnly>
  );
}
