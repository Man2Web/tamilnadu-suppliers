"use client";

import React from "react";
import { Building2 } from "lucide-react";
import { useCompany } from "./CompanyContext";

/** The company a bill, quotation or customer belongs to, when it is not the one being worked in. */
export function useOtherCompany(record: { companyId?: string | null } | null | undefined) {
  const { current, companies } = useCompany();
  if (!record || !current) return null;
  const id = record.companyId || companies.find((c) => c.isMain)?.id;
  return id === current.id ? null : companies.find((c) => c.id === id) || null;
}

/** Shown in place of a record of another company, for example after a press on a bill number in Stock. */
export function OtherCompany({ company, word }: { company: { id: string; name: string }; word: string }) {
  const { current, switching, switchTo } = useCompany();
  return (
    <div className="max-w-lg mx-auto mt-6 bg-white border border-slate-200 rounded-xl p-6 text-center">
      <Building2 className="w-8 h-8 mx-auto text-slate-500" strokeWidth={1.5} />
      <h1 className="mt-3 text-xl font-semibold text-slate-900">This {word} belongs to {company.name}</h1>
      <p className="mt-1.5 text-base text-slate-600">You are in {current?.name} now. Switch company to open it.</p>
      <button
        type="button"
        disabled={switching}
        onClick={() => switchTo(company.id, window.location.pathname + window.location.search + window.location.hash)}
        className="mt-5 w-full min-h-12 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-base font-semibold"
      >
        {switching ? "Switching…" : `Switch to ${company.name}`}
      </button>
    </div>
  );
}

/** Opens `children` only for a record of the company being worked in. */
export function InCompany({ record, word, children }: { record: { companyId?: string | null }; word: string; children: React.ReactNode }) {
  const other = useOtherCompany(record);
  return other ? <OtherCompany company={other} word={word} /> : <>{children}</>;
}
