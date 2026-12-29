"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Edit2,
  Trash2,
  Plus,
  Landmark,
  FileText,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Power,
  X,
  MapPin,
  Phone,
  Mail,
} from "lucide-react";
import { Company } from "@/lib/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { isGstRegistered } from "@/lib/calculations/financial";

/** A company with where its bill numbers stand this financial year (sent to the Super Admin only). */
type CompanyWithNextBill = Company & {
  nextBill?: { yearLabel: string | null; nextBillNumber: string; lastUsed: number } | null;
};

export default function CompaniesPage() {
  const { isSuperAdmin, fetchWithAuth, loading: authLoading } = useAuth();
  const [companies, setCompanies] = useState<CompanyWithNextBill[]>([]);
  const [loading, setLoading] = useState(true);
  const [alertMessage, setAlertMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  // The message box is at the top of the page and the buttons are further down: bring it into view
  useEffect(() => {
    if (alertMessage) alertRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [alertMessage]);

  const loadCompanies = () => {
    setLoading(true);
    fetch("/api/companies?withNextBill=1")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadCompanies();
  }, []);

  const showAlert = (text: string, type: "success" | "error") => {
    setAlertMessage({ text, type });
    // Errors stay until closed so they are not missed; success messages go away by themselves
    if (type === "success") setTimeout(() => setAlertMessage(null), 6000);
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;

    try {
      const res = await fetchWithAuth(`/api/companies/${id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showAlert("Company deleted.", "success");
        loadCompanies();
      } else {
        // e.g. "This company has bills, quotations or payments, so it cannot be deleted. Switch it off instead."
        showAlert(data.error || "Could not delete the company. Please try again.", "error");
      }
    } catch (e: any) {
      showAlert(e.message, "error");
    }
  };

  const handleToggleActive = async (id: string, currentActive: boolean) => {
    try {
      const res = await fetchWithAuth(`/api/companies/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ isActive: !currentActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showAlert(`Company ${!currentActive ? "switched on" : "switched off"}.`, "success");
        loadCompanies();
      } else {
        showAlert(data.error || "Could not switch the company on or off. Please try again.", "error");
      }
    } catch (e: any) {
      showAlert(e.message, "error");
    }
  };

  // Companies are Super Admin only (the server refuses everyone else too)
  // Wait until it is known who is signed in, so that nobody sees a false "only the owner" message
  if (authLoading) return <div className="py-16 text-center text-base text-slate-500">Loading…</div>;
  if (!isSuperAdmin) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4">
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 bg-amber-100 text-amber-700 rounded-full flex items-center justify-center mx-auto shadow-inner">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-semibold text-amber-900">Only the owner can change companies</h2>
          <p className="text-sm text-amber-800 max-w-lg mx-auto">Ask the owner to give you access.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-[1600px] mx-auto pb-12">
      {/* Alert Banner */}
      {alertMessage && (
        <div
          ref={alertRef}
          role={alertMessage.type === "error" ? "alert" : "status"}
          className={`p-4 rounded-lg flex items-center justify-between text-xs font-semibold shadow-xs ${
            alertMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-300"
              : "bg-red-50 text-red-800 border border-red-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {alertMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{alertMessage.text}</span>
          </div>
          <button
            onClick={() => setAlertMessage(null)}
            className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      aria-label="Close"
          >
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Header & Role Bar */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="w-6 h-6 text-blue-600" />
              Companies
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            The companies that make bills: GST, bank details and bill numbers. Old bills keep the company details they were made with.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-3">
          <Link
            href="/companies/new"
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition"
          >
            <Plus className="w-4 h-4" />
            <span>Add company</span>
          </Link>
        </div>
      </div>

      {/* List of Companies */}
      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500 font-medium">Loading companies...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {companies.map((c) => (
            <div
              key={c.id}
              className={`bg-white rounded-xl p-5 border shadow-xs space-y-4 transition ${
                c.isActive ? "border-slate-200" : "border-slate-200 bg-slate-50/50 opacity-75"
              } border-t-4 ${
                isGstRegistered(c.gstType) ? "border-t-emerald-600" : "border-t-amber-500"
              }`}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-semibold text-slate-900">{c.displayName}</h2>
                    <span className={`pill ${isGstRegistered(c.gstType) ? "pill-green" : "pill-gray"}`}>
                      {isGstRegistered(c.gstType) ? "GST" : "No GST"}
                    </span>
                    <span className={`pill ${c.isActive ? "pill-gray" : "pill-red"}`}>
                      {c.isActive ? "Active" : "Switched off"}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-600 mt-0.5">{c.name}</div>
                </div>

                <div className="flex items-center gap-1.5">
                  <Link
                    href={`/companies/${c.id}/edit`}
                    className="w-10 h-10 inline-flex items-center justify-center rounded-lg hover:bg-slate-100 text-blue-600 transition"
                    title="Edit Company"
                  >
                    <Edit2 className="w-4 h-4" />
                  </Link>
                  <button
                    onClick={() => handleToggleActive(c.id, c.isActive)}
                    className={`w-10 h-10 inline-flex items-center justify-center rounded-lg transition ${
                      c.isActive ? "text-amber-600 hover:bg-amber-50" : "text-emerald-600 hover:bg-emerald-50"
                    }`}
                    title={c.isActive ? "Switch off (stop using this company)" : "Switch on"}
                  >
                    <Power className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(c.id, c.displayName)}
                    className="w-10 h-10 inline-flex items-center justify-center rounded-lg hover:bg-red-50 text-red-600 transition"
                    title="Delete Company"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-600 space-y-1">
                <div className="flex items-start gap-1.5"><MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" /> {c.address}</div>
                <div className="flex gap-4">
                  <span className="inline-flex items-center gap-1.5"><Phone className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" /> {c.phone || "Not set"}</span>
                  <span className="inline-flex items-center gap-1.5"><Mail className="w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" /> {c.email || "Not set"}</span>
                </div>
              </div>

              {/* GST & Tax treatment */}
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500 font-medium">GST Registration:</span>
                  <span className="font-semibold text-slate-900">
                    {isGstRegistered(c.gstType) ? "GST Registered (18% Tax Rate)" : "Non-GST Registered"}
                  </span>
                </div>
                {isGstRegistered(c.gstType) && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-medium">GSTIN:</span>
                    <span className="font-mono text-slate-900 font-semibold">{c.gstin || "Not specified"}</span>
                  </div>
                )}
                {isGstRegistered(c.gstType) && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-medium">SAC code:</span>
                    {c.sacCode ? (
                      <span className="font-mono text-slate-900 font-semibold">{c.sacCode}</span>
                    ) : (
                      <span className="text-amber-700">Not added (needed for the GST report)</span>
                    )}
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500 font-medium">State / Code:</span>
                  <span className="text-slate-900">{c.state} ({c.stateCode})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 font-medium">Default Place of Supply:</span>
                  <span className="text-slate-900">{c.placeOfSupply}</span>
                </div>
              </div>

              {/* Bank details & Numbering */}
              <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100">
                <div className="space-y-0.5">
                  <div className="text-slate-500 font-semibold flex items-center gap-1">
                    <Landmark className="w-3 h-3 text-blue-600" /> Bank Details
                  </div>
                  <div className="text-slate-900 font-semibold">{c.bankName}</div>
                  <div className="font-mono text-slate-600">A/C: {c.bankAccountNo}</div>
                  <div className="font-mono text-slate-600">IFSC: {c.bankIfsc}</div>
                </div>

                <div className="space-y-0.5">
                  <div className="text-slate-500 font-semibold flex items-center gap-1">
                    <FileText className="w-3 h-3 text-indigo-600" /> Numbers
                  </div>
                  <div className="text-slate-700">
                    Next bill:{" "}
                    <code className="text-blue-700 font-semibold">
                      {c.nextBill ? c.nextBill.nextBillNumber : `${c.invoicePrefix}…`}
                    </code>
                  </div>
                  <div className="text-slate-700">Quotation: <code className="text-indigo-700 font-semibold">{c.quotationPrefix}</code></div>
                  <div className="text-slate-700">Delivery challan: <code className="text-emerald-700 font-semibold">{c.gatePassPrefix}</code></div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
