"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Plus, Search } from "lucide-react";
import NumberInput from "@/components/ui/NumberInput";
import { enterMovesToNextField } from "@/lib/utils/formKeys";
import { EXPENSE_CATEGORIES, expenseCategoryLabel, paidThroughLabel } from "@/lib/books/expenseCategories";
import { vendorNameKey, type VendorBalance } from "@/lib/books/payables";
import type { Expense, PaidThrough, Vendor } from "@/lib/types/modules";
import type { Company } from "@/lib/types";
import { companyLabel, mainCompany, recordCompanyId } from "@/lib/books/companies";
import {
  Dialog,
  OwnerOnly,
  PaidThroughPicker,
  dangerBtn,
  dateLabel,
  fieldCls,
  labelCls,
  primaryBtn,
  rupees,
  secondaryBtn,
  todayInIndia,
} from "@/components/books/ui";
import DownloadExcel from "@/components/ui/DownloadExcel";
import { usePeriod } from "@/components/books/Period";

// ============================================================================
// Expenses (Zoho Books style): every rupee the shop spends that is not a
// purchase of stock - salary, diesel, rent, electricity, repairs, tea.
// ============================================================================


interface FormState {
  id: string | null;
  expenseDate: string;
  category: string;
  amount: number | "";
  paidThrough: PaidThrough;
  paidTo: string;
  vendorId: string | null;
  reference: string;
  showGst: boolean;
  gstAmount: number | "";
  vendorGstin: string;
  notes: string;
  /** The company the money was spent for (filled in with the main company). */
  companyId: string;
}

const blankForm = (companyId = ""): FormState => ({
  id: null,
  expenseDate: todayInIndia(),
  category: "",
  amount: "",
  paidThrough: "CASH",
  paidTo: "",
  vendorId: null,
  reference: "",
  showGst: false,
  gstAmount: "",
  vendorGstin: "",
  notes: "",
  companyId,
});

function ExpensesScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const [expenses, setExpenses] = useState<Expense[] | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  // What we owe each vendor for purchases (to warn when an expense is paid to one of them).
  const [owed, setOwed] = useState<VendorBalance[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dates = usePeriod("month", ["month", "last-month", "year", "last-year", "all", "custom"]);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [eRes, vRes, pRes, cRes] = await Promise.all([
        fetch("/api/expenses", { credentials: "include", cache: "no-store" }),
        fetch("/api/vendors", { credentials: "include" }),
        fetch("/api/vendor-payments", { credentials: "include", cache: "no-store" }),
        fetch("/api/companies", { credentials: "include", cache: "no-store" }),
      ]);
      const eData = await eRes.json().catch(() => null);
      if (!eRes.ok) throw new Error(eData?.error || "Could not load expenses.");
      setExpenses(Array.isArray(eData) ? eData : []);
      const vData = await vRes.json().catch(() => []);
      setVendors(Array.isArray(vData) ? vData.filter((v: Vendor) => v.isActive) : []);
      const pData = await pRes.json().catch(() => null);
      setOwed(pRes.ok && Array.isArray(pData?.payables?.vendors) ? pData.payables.vendors : []);
      const cData = await cRes.json().catch(() => []);
      setCompanies(cRes.ok && Array.isArray(cData) ? cData : []);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load expenses.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Company: filled in with the main company; the choice shows only when more than one company is switched on.
  const mainId = useMemo(() => mainCompany(companies)?.id || "", [companies]);
  const activeCompanies = companies.filter((c) => c.isActive !== false);
  const companyName = useMemo(() => new Map(companies.map((c) => [c.id, companyLabel(c)])), [companies]);
  const showCompanyColumn = companies.length > 1;

  // Opened from the sidebar "+": show a blank form, then tidy the address.
  const wantNew = params.get("new");
  useEffect(() => {
    if (!wantNew) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm(blankForm());
    router.replace("/expenses");
  }, [wantNew, router]);
  // Empty until the companies are loaded: the main company is used then.
  const formCompanyId = form?.companyId || mainId;

  const today = todayInIndia();
  const shown = useMemo(() => {
    if (!expenses) return [];
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (!dates.covers(e.expenseDate)) return false;
      if (category && e.category !== category) return false;
      if (q) {
        const hay = `${e.expenseNumber} ${e.paidTo || ""} ${e.reference || ""} ${e.notes || ""} ${expenseCategoryLabel(e.category)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenses, dates.range, category, search]);
  const total = shown.reduce((s, e) => s + e.amount, 0);

  const openNew = () => {
    setFormError(null);
    setNotice(null);
    setForm(blankForm());
  };
  const openEdit = (e: Expense) => {
    setFormError(null);
    setNotice(null);
    setForm({
      id: e.id,
      expenseDate: e.expenseDate,
      category: e.category,
      amount: e.amount,
      paidThrough: e.paidThrough,
      paidTo: e.paidTo || "",
      vendorId: e.vendorId || null,
      reference: e.reference || "",
      showGst: e.gstAmount > 0 || Boolean(e.vendorGstin),
      gstAmount: e.gstAmount > 0 ? e.gstAmount : "",
      vendorGstin: e.vendorGstin || "",
      notes: e.notes || "",
      companyId: e.companyId || "",
    });
  };
  const close = () => setForm(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  const onPaidTo = (value: string) => {
    const match = vendors.find((v) => vendorNameKey(v.name) === vendorNameKey(value));
    setForm((f) => (f ? { ...f, paidTo: value, vendorId: match ? match.id : null, vendorGstin: f.vendorGstin || match?.gstin || "" } : f));
  };

  // "Paid to" is a vendor we owe for purchases: that money belongs in Payments made, not in Expenses.
  const owedToPaidTo = (() => {
    if (!form || (!form.vendorId && !form.paidTo.trim())) return null;
    const v = owed.find((b) => (form.vendorId ? b.vendorId === form.vendorId : vendorNameKey(b.name) === vendorNameKey(form.paidTo)));
    return v && v.balance > 0.005 ? v : null;
  })();

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!form) return;
    setFormError(null);
    if (!form.category) return setFormError("Choose what the money was spent on.");
    if (form.amount === "" || Number(form.amount) <= 0) return setFormError("Type the amount spent.");
    setSaving(true);
    try {
      const body = {
        expenseDate: form.expenseDate,
        category: form.category,
        amount: Number(form.amount),
        paidThrough: form.paidThrough,
        paidTo: form.paidTo,
        vendorId: form.vendorId,
        reference: form.reference,
        gstAmount: form.showGst && form.gstAmount !== "" ? Number(form.gstAmount) : 0,
        vendorGstin: form.showGst ? form.vendorGstin : "",
        notes: form.notes,
        companyId: formCompanyId || null,
      };
      const res = await fetch(form.id ? `/api/expenses/${form.id}` : "/api/expenses", {
        method: form.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the expense.");
      setNotice(form.id ? `${data.expenseNumber} saved` : `${data.expenseNumber} added: ${rupees(data.amount)} for ${expenseCategoryLabel(data.category)}`);
      if (!form.id && data.expenseDate) {
        // Make sure the new expense is visible in the list.
        if (!dates.covers(data.expenseDate)) dates.setPeriod("all");
      }
      close();
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not save the expense.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!form?.id) return;
    if (!window.confirm("Delete this expense? This cannot be undone.")) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/expenses/${form.id}`, { method: "DELETE", credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete the expense.");
      setNotice("Expense deleted");
      close();
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Could not delete the expense.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Expenses</h1>
          <p className="mt-1 text-base text-slate-500">Money spent on running the business: salary, diesel, rent, repairs and more</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DownloadExcel
            file={`Expenses ${dates.label}`}
            disabled={!shown.length}
            className={secondaryBtn}
            sheets={() => [
              {
                name: "Expenses",
                about: [dates.label, category ? expenseCategoryLabel(category) : ""],
                rows: shown,
                columns: [
                  { label: "Expense no.", value: (e: Expense) => e.expenseNumber },
                  { label: "Date", type: "date", value: (e: Expense) => e.expenseDate },
                  { label: "Spent on", width: 26, value: (e: Expense) => expenseCategoryLabel(e.category) },
                  { label: "Paid to", width: 26, value: (e: Expense) => e.paidTo },
                  { label: "Paid by", width: 14, value: (e: Expense) => paidThroughLabel(e.paidThrough) },
                  { label: "Bill no.", value: (e: Expense) => e.reference },
                  { label: "Vendor GSTIN", value: (e: Expense) => e.vendorGstin },
                  { label: "Company", width: 26, value: (e: Expense) => companyName.get(recordCompanyId(e.companyId, mainId) || "") },
                  { label: "GST in it", type: "money", value: (e: Expense) => e.gstAmount || null },
                  { label: "Amount", type: "money", value: (e: Expense) => e.amount },
                  { label: "Note", width: 30, value: (e: Expense) => e.notes },
                ],
              },
            ]}
          />
          <button type="button" onClick={openNew} className={primaryBtn}>
            <Plus className="w-4 h-4" strokeWidth={2} />
            New expense
          </button>
        </div>
      </header>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-800">{notice}</div>}
      {loadError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-800">{loadError}</div>}

      <div className="flex flex-wrap items-center gap-3">
        {dates.picker}
        <select aria-label="Spent on" value={category} onChange={(e) => setCategory(e.target.value)} className={`${fieldCls} sm:w-auto! h-10 text-sm`}>
          <option value="">Everything</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <label className="relative flex-1 min-w-48 max-w-sm">
          <span className="sr-only">Search</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className={`${fieldCls} h-10 pl-9 text-sm`} />
        </label>
        <p className="ml-auto text-base text-slate-600">
          {shown.length} {shown.length === 1 ? "expense" : "expenses"} · <span className="font-semibold text-slate-900 tabular-nums">{rupees(total)}</span>
        </p>
      </div>

      <section className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
        {expenses === null && !loadError ? (
          <p className="px-5 py-12 text-center text-base text-slate-500">Loading expenses…</p>
        ) : shown.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-base text-slate-600">{expenses && expenses.length > 0 ? "No expenses match" : "No expenses yet"}</p>
            {expenses && expenses.length === 0 && (
              <button type="button" onClick={openNew} className={`${primaryBtn} mt-4`}>
                <Plus className="w-4 h-4" strokeWidth={2} />
                Add the first expense
              </button>
            )}
          </div>
        ) : (
          <table className="cards w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-3 px-4 font-medium">Date</th>
                <th className="py-3 px-4 font-medium">Spent on</th>
                <th className="py-3 px-4 font-medium">Paid to</th>
                <th className="py-3 px-4 font-medium">Paid by</th>
                <th className="py-3 px-4 font-medium">Bill no.</th>
                {showCompanyColumn && <th className="py-3 px-4 font-medium">Company</th>}
                <th className="py-3 px-4 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr
                  key={e.id}
                  onClick={() => openEdit(e)}
                  className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50 cursor-pointer"
                >
                  <td data-label="Date" className="py-3 px-4 whitespace-nowrap">
                    <button type="button" onClick={() => openEdit(e)} className="text-left text-slate-900 hover:underline focus:outline-none focus:underline">
                      {dateLabel(e.expenseDate)}
                    </button>
                    <span className="block text-xs text-slate-500">{e.expenseNumber}</span>
                  </td>
                  <td className="card-title py-3 px-4 text-slate-900">
                    {expenseCategoryLabel(e.category)}
                    {e.notes && <span className="block text-xs text-slate-500 truncate max-w-64">{e.notes}</span>}
                  </td>
                  <td data-label="Paid to" className="py-3 px-4 text-slate-700">{e.paidTo || "—"}</td>
                  <td data-label="Paid by" className="py-3 px-4 text-slate-700">{paidThroughLabel(e.paidThrough)}</td>
                  <td data-label="Bill no." className="py-3 px-4 text-slate-700">{e.reference || "—"}</td>
                  {showCompanyColumn && <td data-label="Company" className="py-3 px-4 text-slate-700">{companyName.get(recordCompanyId(e.companyId, mainId) || "") || "—"}</td>}
                  <td data-label="Amount" className="card-side py-3 px-4 text-right font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {rupees(e.amount)}
                    {e.gstAmount > 0 && <span className="block text-xs font-normal text-slate-500">GST {rupees(e.gstAmount)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {form && (
        <Dialog
          title={form.id ? "Edit expense" : "New expense"}
          labelId="expense-form-title"
          onClose={close}
          onSubmit={save}
          onKeyDown={enterMovesToNextField}
          footer={
            <>
              {form.id && (
                <button type="button" onClick={remove} disabled={deleting || saving} className={`${dangerBtn} mr-auto`}>
                  {deleting ? "Deleting…" : "Delete"}
                </button>
              )}
              <button type="button" onClick={close} className={secondaryBtn}>
                Cancel
              </button>
              <button type="submit" disabled={saving || deleting} className={primaryBtn}>
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? "Saving…" : "Save expense"}
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls} htmlFor="exp-category">
                Spent on
              </label>
              <select id="exp-category" autoFocus value={form.category} onChange={(e) => set("category", e.target.value)} className={fieldCls}>
                <option value="">Choose…</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="exp-amount">
                Amount (₹)
              </label>
              <NumberInput
                id="exp-amount"
                min="0"
                step="0.01"
                value={form.amount}
                placeholder="0.00"
                onChange={(e) => set("amount", e.target.value === "" ? "" : Math.max(0, Number(e.target.value) || 0))}
                className={`${fieldCls} tabular-nums`}
              />
            </div>
            {(activeCompanies.length > 1 || (formCompanyId !== mainId && companies.length > 1)) && (
              <div className="sm:col-span-2">
                <label className={labelCls} htmlFor="exp-company">
                  Company
                </label>
                <select id="exp-company" value={formCompanyId} onChange={(e) => set("companyId", e.target.value)} className={fieldCls}>
                  {companies
                    .filter((c) => c.isActive !== false || c.id === formCompanyId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {companyLabel(c)}
                        {c.isActive === false ? " (switched off)" : ""}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div className="sm:col-span-2">
              <span className={labelCls}>Paid by</span>
              <PaidThroughPicker name="exp-paid-through" value={form.paidThrough} onChange={(v) => set("paidThrough", v)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="exp-date">
                Date
              </label>
              <input id="exp-date" type="date" value={form.expenseDate} max={today} onChange={(e) => set("expenseDate", e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="exp-paid-to">
                Paid to <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="exp-paid-to" list="exp-vendors" value={form.paidTo} maxLength={255} onChange={(e) => onPaidTo(e.target.value)} placeholder="e.g. Indian Oil bunk" className={fieldCls} />
              <datalist id="exp-vendors">
                {vendors.map((v) => (
                  <option key={v.id} value={v.name} />
                ))}
              </datalist>
            </div>
            {owedToPaidTo && (
              <div role="note" className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                You owe {owedToPaidTo.name} {rupees(owedToPaidTo.balance)} for purchases. To pay that, use{" "}
                <Link href={`/purchases/payments?vendor=${encodeURIComponent(owedToPaidTo.key)}`} className="font-medium text-blue-700 underline">
                  Payments made
                </Link>
                .
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor="exp-ref">
                Bill or receipt no. <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="exp-ref" value={form.reference} maxLength={100} onChange={(e) => set("reference", e.target.value)} className={fieldCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="exp-notes">
                Note <span className="font-normal text-slate-500">(if any)</span>
              </label>
              <input id="exp-notes" value={form.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} placeholder="e.g. December salary for Ravi" className={fieldCls} />
            </div>

            <div className="sm:col-span-2">
              {!form.showGst ? (
                <button type="button" onClick={() => set("showGst", true)} className="text-sm text-blue-700 hover:underline">
                  + Add GST details (to claim GST back)
                </button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg bg-slate-50 border border-slate-200 p-4">
                  <div>
                    <label className={labelCls} htmlFor="exp-gst">
                      GST in this amount (₹)
                    </label>
                    <NumberInput
                      id="exp-gst"
                      min="0"
                      step="0.01"
                      value={form.gstAmount}
                      placeholder="0.00"
                      onChange={(e) => set("gstAmount", e.target.value === "" ? "" : Math.max(0, Number(e.target.value) || 0))}
                      className={`${fieldCls} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="exp-gstin">
                      Their GSTIN
                    </label>
                    <input
                      id="exp-gstin"
                      value={form.vendorGstin}
                      maxLength={15}
                      onChange={(e) => set("vendorGstin", e.target.value.toUpperCase())}
                      placeholder="15 letters and numbers"
                      className={`${fieldCls} uppercase`}
                    />
                  </div>
                </div>
              )}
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

export default function ExpensesPage() {
  return (
    <OwnerOnly>
      <Suspense fallback={<div className="py-16 text-center text-base text-slate-500">Loading…</div>}>
        <ExpensesScreen />
      </Suspense>
    </OwnerOnly>
  );
}
