"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, Pencil, Plus, Search, ShoppingCart, Trash2, Truck, X, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { checkGstin } from "@/lib/utils/gstin";
import type { Vendor } from "@/lib/types/modules";

const emptyForm = {
  id: "",
  name: "",
  contactPerson: "",
  mobile: "",
  email: "",
  gstin: "",
  address: "",
  supplies: "",
  notes: "",
  isActive: true,
};

export default function VendorsPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-xs text-slate-500">Loading vendors…</div>}>
      <VendorsFromUrl />
    </Suspense>
  );
}

/** Reads ?q= (from the top-menu search) and restarts the screen when it changes. */
function VendorsFromUrl() {
  const q = useSearchParams().get("q") || "";
  return <VendorsScreen key={q} initialQuery={q} />;
}

function VendorsScreen({ initialQuery }: { initialQuery: string }) {
  const { hasPermission, loading: authLoading } = useAuth();
  const canView = [...ROUTE_PERMISSIONS.purchaseRead, ...ROUTE_PERMISSIONS.purchaseManage].some((p) => hasPermission(p));
  const canManage = ROUTE_PERMISSIONS.purchaseManage.some((p) => hasPermission(p));

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState(initialQuery);
  const [showInactive, setShowInactive] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/vendors", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load vendors.");
        setVendors(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return vendors
      .filter((v) => showInactive || v.isActive)
      .filter(
        (v) =>
          !needle ||
          [v.name, v.contactPerson, v.mobile, v.email, v.gstin, v.address, v.supplies].some((f) => String(f || "").toLowerCase().includes(needle))
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [vendors, search, showInactive]);

  const inactiveCount = vendors.filter((v) => !v.isActive).length;
  const gstinCheck = form.gstin.trim() ? checkGstin(form.gstin) : null;

  const openNew = () => {
    setForm(emptyForm);
    setError(null);
    setShowForm(true);
  };
  const openEdit = (v: Vendor) => {
    setForm({
      id: v.id,
      name: v.name,
      contactPerson: v.contactPerson || "",
      mobile: v.mobile || "",
      email: v.email || "",
      gstin: v.gstin || "",
      address: v.address || "",
      supplies: v.supplies || "",
      notes: v.notes || "",
      isActive: v.isActive,
    });
    setError(null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (gstinCheck && !gstinCheck.isValid) {
      if (!window.confirm(`The GSTIN looks wrong: ${gstinCheck.problem}\n\nSave anyway?`)) return;
    }
    setSaving(true);
    setError(null);
    try {
      const { id, ...body } = form;
      const res = await fetch(id ? `/api/vendors/${id}` : "/api/vendors", {
        method: id ? "PUT" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the vendor.");
      setNotice(`${data.name || form.name} ${id ? "updated" : "added"}.`);
      setShowForm(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (v: Vendor) => {
    if (!window.confirm(`Delete vendor ${v.name}?\n\nIf there are purchases from this vendor, it will be marked inactive instead.`)) return;
    setError(null);
    const res = await fetch(`/api/vendors/${v.id}`, { method: "DELETE", credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error || "Could not delete the vendor.");
    else setNotice(data.message || "Vendor deleted.");
    setReloadKey((k) => k + 1);
  };

  const field = (key: keyof typeof emptyForm, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="space-y-1">
      <span className="font-semibold text-slate-700">{label}</span>
      <input
        type="text"
        value={String(form[key] ?? "")}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
        {...props}
      />
    </label>
  );

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-500">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view vendors.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2.5">
            <Truck className="w-6 h-6 text-blue-600" />
            Vendors
          </h1>
          <p className="text-xs text-slate-500 mt-1">Suppliers you buy items from. Used when entering purchases.</p>
        </div>
        <div className="flex gap-2 self-start sm:self-auto">
          <Link href="/purchases" className="text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5">
            <ShoppingCart className="w-3.5 h-3.5" /> Purchases
          </Link>
          {canManage && (
            <button onClick={openNew} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Add vendor
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss" className="text-rose-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-start justify-between gap-2">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-emerald-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showForm && canManage && (
        <form onSubmit={save} className="bg-white border border-blue-200 rounded-xl p-4 shadow-xs space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">{form.id ? `Edit ${form.name}` : "Add vendor"}</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {field("name", "Vendor name *", { required: true, placeholder: "e.g. Sri Murugan Tent House" })}
            {field("contactPerson", "Contact person")}
            {field("mobile", "Mobile", { type: "tel", inputMode: "tel" })}
            {field("email", "Email", { type: "email" })}
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">GSTIN</span>
              <input
                type="text"
                value={form.gstin}
                maxLength={15}
                onChange={(e) => setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase().replace(/\s+/g, "") }))}
                placeholder="15 characters"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono uppercase"
              />
              {gstinCheck && (
                <span className={`flex items-center gap-1 text-xs ${gstinCheck.isValid ? "text-emerald-700" : "text-rose-700"}`}>
                  {gstinCheck.isValid ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                  {gstinCheck.isValid ? `Valid format · ${gstinCheck.stateName}` : gstinCheck.problem}
                </span>
              )}
            </label>
            {field("supplies", "Supplies", { placeholder: "e.g. Chairs, tables, carpets" })}
            <label className="space-y-1 md:col-span-2">
              <span className="font-semibold text-slate-700">Address</span>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Notes</span>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
          </div>
          {form.id && (
            <label className="flex items-center gap-2 text-slate-700">
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />
              Active (inactive vendors are hidden when entering purchases)
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs font-semibold px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 disabled:opacity-60">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save vendor
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 p-3 rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, mobile, GSTIN or what they supply…"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        {inactiveCount > 0 && (
          <label className="flex items-center gap-2 text-xs text-slate-600 whitespace-nowrap">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show inactive ({inactiveCount})
          </label>
        )}
      </div>

      <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
        <table className="cards w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
              <th className="py-3 px-3">Vendor</th>
              <th className="py-3 px-3">Contact</th>
              <th className="py-3 px-3">GSTIN</th>
              <th className="py-3 px-3">Supplies</th>
              <th className="py-3 px-3">Address</th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500">
                  {vendors.length === 0 ? "No vendors yet." : "No vendors match the search."}
                </td>
              </tr>
            ) : (
              visible.map((v) => {
                const check = v.gstin ? checkGstin(v.gstin) : null;
                return (
                  <tr key={v.id} className={v.isActive ? "hover:bg-slate-50" : "bg-slate-50/60 text-slate-500"}>
                    <td className="card-title py-3 px-3">
                      <div className="font-semibold text-slate-900">{v.name}</div>
                      {!v.isActive && (
                        <span className="pill pill-gray">Inactive</span>
                      )}
                    </td>
                    <td data-label="Contact" className="py-3 px-3 text-slate-700">
                      {v.contactPerson && <div>{v.contactPerson}</div>}
                      {v.mobile && (
                        <a href={`tel:${v.mobile}`} className="text-blue-600 hover:underline">
                          {v.mobile}
                        </a>
                      )}
                      {v.email && <div className="text-slate-500">{v.email}</div>}
                      {!v.contactPerson && !v.mobile && !v.email && "—"}
                    </td>
                    <td data-label="GSTIN" className="py-3 px-3">
                      {v.gstin ? (
                        <span className="font-mono flex items-center gap-1">
                          {v.gstin}
                          {check && !check.isValid && <XCircle className="w-3 h-3 text-rose-600" aria-label={check.problem} />}
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td data-label="Supplies" className="py-3 px-3 text-slate-700">{v.supplies || "—"}</td>
                    <td data-label="Address" className="py-3 px-3 text-slate-600 max-w-xs">{v.address || "—"}</td>
                    <td className="card-actions py-3 px-3 text-right whitespace-nowrap">
                      <Link href={`/purchases?q=${encodeURIComponent(v.name)}`} className="text-blue-600 hover:underline font-semibold mr-3">
                        Purchases
                      </Link>
                      {canManage && (
                        <>
                          <button onClick={() => openEdit(v)} className="text-blue-600 hover:text-blue-800 mr-3 align-middle" aria-label={`Edit ${v.name}`}>
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button onClick={() => remove(v)} className="text-rose-600 hover:text-rose-800 align-middle" aria-label={`Delete ${v.name}`}>
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
