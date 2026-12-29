"use client";

import React from "react";
import { X } from "lucide-react";
import { PAID_THROUGH } from "@/lib/books/expenseCategories";
import type { PaidThrough } from "@/lib/types/modules";
import { useAuth } from "@/lib/auth/AuthContext";

// Shared pieces for the accounts screens (Expenses, Payments made).

export const fieldCls =
  "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
export const labelCls = "block text-sm font-medium text-slate-700 mb-1.5";

export const rupees = (n: number, decimals = 2) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(
    Number.isFinite(n) ? n : 0
  );

export const dateLabel = (d?: string | null) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export const todayInIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Cash / UPI / Bank transfer / Cheque / Card as big buttons: one tap, no dropdown. */
export function PaidThroughPicker({ value, onChange, name }: { value: PaidThrough; onChange: (v: PaidThrough) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label="Paid by" className="flex flex-wrap gap-2">
      {PAID_THROUGH.map((p) => {
        const on = value === p.key;
        return (
          <label
            key={p.key}
            className={`h-10 px-4 rounded-lg border text-sm flex items-center cursor-pointer select-none transition-colors focus-within:ring-2 focus-within:ring-blue-300 ${
              on ? "bg-blue-50 border-blue-600 text-blue-800 font-medium" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            <input type="radio" name={name} value={p.key} checked={on} onChange={() => onChange(p.key)} className="sr-only" />
            {p.label}
          </label>
        );
      })}
    </div>
  );
}

export function Dialog({
  title,
  labelId,
  onClose,
  children,
  footer,
  onSubmit,
  onKeyDown,
}: {
  title: string;
  labelId: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
  onSubmit: (e: React.FormEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLFormElement>) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[1100] bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto overscroll-contain [&>*]:my-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelId}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
    >
      <form onSubmit={onSubmit} onKeyDown={onKeyDown} className="w-full max-w-xl bg-white rounded-xl shadow-xl my-8">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id={labelId} className="text-lg font-semibold text-slate-900">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-3 px-5 py-4 border-t border-slate-200">{footer}</div>
      </form>
    </div>
  );
}

/** Accounts screens are for the owner and admins; others see a plain message. */
export function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;
  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto mt-16 rounded-xl border border-slate-200 bg-white px-6 py-8 text-center">
        <p className="text-lg font-medium text-slate-900">Only the owner or an admin can open this page</p>
        <p className="mt-2 text-base text-slate-600">Ask the owner if you need to see it.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export const primaryBtn =
  "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-300";
export const secondaryBtn =
  "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300";
export const dangerBtn =
  "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-sm disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-rose-200";
