"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CalendarRange, CheckCircle2, Loader2, Plus, Power, Trash2, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import type { FinancialYear } from "@/lib/types/modules";

const formatDate = (d: string) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

/** Indian financial year that starts on 1 April of `startYear`. */
function fyFor(startYear: number) {
  return {
    label: `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
  };
}

/** Suggests the year after the latest one, or the current financial year when there are none. */
function suggestNext(years: FinancialYear[]) {
  if (years.length === 0) {
    const today = new Date();
    return fyFor(today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1);
  }
  const latestEnd = years.reduce((max, y) => (y.endDate > max ? y.endDate : max), years[0].endDate);
  return fyFor(Number(latestEnd.slice(0, 4)));
}

export default function FinancialYearsPage() {
  const { hasPermission, loading: authLoading } = useAuth();
  const canView = ROUTE_PERMISSIONS.financialYearRead.some((p) => hasPermission(p));
  const canManage = ROUTE_PERMISSIONS.financialYearManage.some((p) => hasPermission(p));

  const [years, setYears] = useState<FinancialYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ label: "", startDate: "", endDate: "", makeActive: false });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/financial-years", { credentials: "include" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load financial years.");
        setYears(Array.isArray(data) ? data : []);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const reload = () => setReloadKey((k) => k + 1);
  const active = useMemo(() => years.find((y) => y.isActive) || null, [years]);

  const openForm = () => {
    const next = suggestNext(years);
    setForm({ ...next, makeActive: !active });
    setError(null);
    setShowForm(true);
  };

  const onDatesChange = (patch: Partial<typeof form>) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      // Keep the label in step with the dates unless the user typed their own.
      const auto = prev.startDate && prev.endDate ? `${prev.startDate.slice(0, 4)}-${prev.endDate.slice(2, 4)}` : "";
      if (!prev.label || prev.label === auto) {
        next.label = next.startDate && next.endDate ? `${next.startDate.slice(0, 4)}-${next.endDate.slice(2, 4)}` : "";
      }
      return next;
    });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/financial-years", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not create the financial year.");
      setNotice(`Financial year ${data.label} added${data.isActive ? " and made active" : ""}.`);
      setShowForm(false);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const activate = async (fy: FinancialYear) => {
    const msg = active
      ? `Make ${fy.label} the active financial year?\n\nNew bills will be numbered in ${fy.label} instead of ${active.label}. Bills already made keep their numbers.`
      : `Make ${fy.label} the active financial year?\n\nNew bills will be numbered in ${fy.label}, starting from 0001.`;
    if (!window.confirm(msg)) return;
    setBusyId(fy.id);
    setError(null);
    try {
      const res = await fetch(`/api/financial-years/${fy.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "activate" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not activate the financial year.");
      setNotice(`${fy.label} is now the active financial year.`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (fy: FinancialYear) => {
    if (!window.confirm(`Delete financial year ${fy.label}? This cannot be undone.`)) return;
    setBusyId(fy.id);
    setError(null);
    try {
      const res = await fetch(`/api/financial-years/${fy.id}`, { method: "DELETE", credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete the financial year.");
      setNotice(`Financial year ${fy.label} deleted.`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const stopNumbering = async () => {
    if (
      !window.confirm(
        `Stop financial-year bill numbering?\n\n${active ? `${active.label} will no longer be active. ` : ""}New bills will go back to the company's running bill number. Bills already made keep their numbers.`
      )
    )
      return;
    setBusyId("all");
    setError(null);
    try {
      const res = await fetch("/api/financial-years", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deactivate-all" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not stop financial-year numbering.");
      setNotice("Financial-year numbering stopped. New bills use the company's running number.");
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-400">Loading…</div>;

  if (!canView) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to view financial years.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <CalendarRange className="w-6 h-6 text-blue-600" />
            Financial Years for Billing
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Bill numbers restart from 0001 in each financial year and include its label (for example <span className="font-mono">2026-27/0001</span>).
            Only one financial year is active at a time.
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2">
            {active && (
              <button
                onClick={stopNumbering}
                disabled={busyId !== null}
                className="text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 disabled:opacity-60"
              >
                <Power className="w-3.5 h-3.5" /> Stop financial-year numbering
              </button>
            )}
            <button
              onClick={openForm}
              className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add financial year
            </button>
          </div>
        )}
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

      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs text-xs text-slate-700">
        {active ? (
          <span>
            New bills are numbered in <span className="font-bold text-slate-900">{active.label}</span> ({formatDate(active.startDate)} – {formatDate(active.endDate)}).
          </span>
        ) : (
          <span>No financial year is active. New bills use each company&apos;s running bill number.</span>
        )}
      </div>

      {showForm && canManage && (
        <form onSubmit={save} className="bg-white border border-blue-200 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Add financial year</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Start date</span>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => onDatesChange({ startDate: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">End date</span>
              <input
                type="date"
                required
                value={form.endDate}
                onChange={(e) => onDatesChange({ endDate: e.target.value })}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Label (shown in bill numbers)</span>
              <input
                type="text"
                required
                value={form.label}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                placeholder="2027-28"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={form.makeActive} onChange={(e) => setForm((f) => ({ ...f, makeActive: e.target.checked }))} />
            Make this the active financial year now{active ? ` (instead of ${active.label})` : ""}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="text-xs font-semibold px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="text-xs font-semibold px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 disabled:opacity-60">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl overflow-hidden border border-slate-200 shadow-sm">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 uppercase tracking-wider text-[11px]">
              <th className="py-3 px-3">Financial year</th>
              <th className="py-3 px-3">From</th>
              <th className="py-3 px-3">To</th>
              <th className="py-3 px-3 text-center">Bills numbered</th>
              <th className="py-3 px-3">Status</th>
              {canManage && <th className="py-3 px-3 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading…
                </td>
              </tr>
            ) : years.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">
                  No financial years yet.{canManage ? " Add one to start numbering bills by financial year." : ""}
                </td>
              </tr>
            ) : (
              years.map((fy) => (
                <tr key={fy.id} className={fy.isActive ? "bg-emerald-50/40" : "hover:bg-slate-50"}>
                  <td className="py-3 px-3 font-bold text-slate-900 font-mono">{fy.label}</td>
                  <td className="py-3 px-3 text-slate-700">{formatDate(fy.startDate)}</td>
                  <td className="py-3 px-3 text-slate-700">{formatDate(fy.endDate)}</td>
                  <td className="py-3 px-3 text-center font-mono">{fy.billCount ?? 0}</td>
                  <td className="py-3 px-3">
                    {fy.isActive ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Active
                      </span>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-50 text-slate-600 border border-slate-200">Inactive</span>
                    )}
                  </td>
                  {canManage && (
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {!fy.isActive && (
                        <button
                          onClick={() => activate(fy)}
                          disabled={busyId !== null}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60"
                        >
                          {busyId === fy.id ? "Working…" : "Make active"}
                        </button>
                      )}
                      {(fy.billCount ?? 0) === 0 && (
                        <button
                          onClick={() => remove(fy)}
                          disabled={busyId !== null}
                          className="ml-2 text-rose-600 hover:text-rose-800 disabled:opacity-60 align-middle"
                          aria-label={`Delete ${fy.label}`}
                          title="Delete (only possible while no bill is numbered in it)"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
