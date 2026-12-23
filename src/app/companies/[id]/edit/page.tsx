"use client";

import React, { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building2,
  ArrowLeft,
  Save,
  ShieldCheck,
  Landmark,
  FileText,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Power,
} from "lucide-react";
import { Company, GstType } from "@/lib/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { isGstRegistered } from "@/lib/calculations/financial";
import { sacCodeProblem } from "@/lib/books/sacCode";

export default function EditCompanyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const companyId = resolvedParams.id;
  const router = useRouter();
  const { isSuperAdmin, fetchWithAuth } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [company, setCompany] = useState<Company | null>(null);
  // Where bill numbers stand this financial year, and the "Next bill number" box
  const [nextBill, setNextBill] = useState<{ yearLabel: string | null; prefix: string; lastUsed: number; nextNo: number; nextBillNumber: string } | null>(null);
  const [nextBillNumber, setNextBillNumber] = useState("");

  useEffect(() => {
    setLoading(true);
    fetch(`/api/companies/${companyId}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        const { nextBill: nb, ...rest } = data;
        setCompany(rest);
        setNextBill(nb || null);
        setNextBillNumber(nb ? String(nb.nextNo) : "");
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [companyId]);

  const handleChange = (field: keyof Company, value: any) => {
    if (!company) return;
    setCompany({ ...company, [field]: value });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company) return;
    if (!company.name || !company.displayName) {
      setError("Company legal name and display name are required.");
      return;
    }
    if (isGstRegistered(company.gstType) && !company.gstin) {
      setError("Type the company's GSTIN (a GST registered company needs one).");
      return;
    }
    const sacProblem = sacCodeProblem(company.sacCode);
    if (sacProblem) {
      setError(sacProblem);
      return;
    }
    const typedNext = nextBillNumber.trim();
    if (nextBill && typedNext && !/^\d+$/.test(typedNext)) {
      setError("Type the next bill number as a whole number, for example 25.");
      return;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await fetchWithAuth(`/api/companies/${companyId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...company,
          // Only when changed: the server refuses a number at or below a bill already made
          ...(nextBill && typedNext && Number(typedNext) !== nextBill.nextNo ? { nextBillNumber: Number(typedNext) } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save the company.");

      setSuccess("Company saved.");
      setTimeout(() => router.push("/companies"), 1200);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4 text-center text-slate-500 font-medium">
        Loading company profile...
      </div>
    );
  }

  if (!company) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4 text-center">
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-8">
          <h2 className="text-lg font-semibold text-rose-900">Company Not Found</h2>
          <p className="text-sm text-rose-700 mt-2">{error || "Could not retrieve the requested company profile."}</p>
          <Link
            href="/companies"
            className="inline-flex items-center gap-2 mt-4 px-4 py-2 bg-slate-800 text-white rounded-lg text-xs font-semibold"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Companies
          </Link>
        </div>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="max-w-4xl mx-auto py-12 px-4 text-center">
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8">
          <h2 className="text-lg font-semibold text-amber-900">Only the owner can change companies</h2>
          <p className="text-sm text-amber-700 mt-2">
            Ask the owner to give you access.
          </p>
          <Link
            href="/companies"
            className="inline-flex items-center gap-2 mt-4 px-4 py-2 bg-slate-800 text-white rounded-lg text-xs font-semibold"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Companies
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/companies"
            className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Building2 className="w-6 h-6 text-blue-600" />
              Edit Company: {company.displayName}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Update billing details, tax configuration, document numbering, and terms.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={saving}
          className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? "Saving Changes..." : "Save Changes"}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center gap-2 font-medium">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section 1: Basic Identity & GST Registration */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            1. Legal Entity & GST Registration
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Company Legal Name *</label>
              <input
                type="text"
                required
                value={company.name || ""}
                onChange={(e) => handleChange("name", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Display / Trade Name *</label>
              <input
                type="text"
                required
                value={company.displayName || ""}
                onChange={(e) => handleChange("displayName", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">GST Registration Status *</label>
              <select
                value={!company.gstType || isGstRegistered(company.gstType) ? "GST_REGISTERED" : "NON_GST"}
                onChange={(e) => handleChange("gstType", e.target.value as GstType)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="GST_REGISTERED">GST Registered (Tax Invoices with CGST/SGST/IGST)</option>
                <option value="NON_GST">Non-GST Entity (Bill of Supply / Delivery Challan)</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                GSTIN {isGstRegistered(company.gstType) && <span className="text-rose-600">*</span>}
              </label>
              <input
                type="text"
                required={isGstRegistered(company.gstType)}
                value={company.gstin || ""}
                onChange={(e) => handleChange("gstin", e.target.value.toUpperCase())}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono uppercase text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">PAN Number</label>
              <input
                type="text"
                value={company.pan || ""}
                onChange={(e) => handleChange("pan", e.target.value.toUpperCase())}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono uppercase text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1" htmlFor="company-sac">
                SAC code (for the GST report)
              </label>
              <input
                id="company-sac"
                type="text"
                inputMode="numeric"
                maxLength={8}
                value={company.sacCode || ""}
                onChange={(e) => handleChange("sacCode", e.target.value.replace(/\D/g, ""))}
                placeholder="e.g. 997319"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <p className="mt-1 text-slate-500">The code for your rental service. Ask your CA if you are not sure.</p>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Company Logo URL</label>
              <input
                type="text"
                value={company.logoUrl || ""}
                onChange={(e) => handleChange("logoUrl", e.target.value)}
                placeholder="https://... or /logo.png"
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Status</label>
              <select
                value={company.isActive ? "ACTIVE" : "INACTIVE"}
                onChange={(e) => handleChange("isActive", e.target.value === "ACTIVE")}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="ACTIVE">Active (used for new quotations and bills)</option>
                <option value="INACTIVE">Switched off (kept only for old records)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Contact & Operating Address */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <Building2 className="w-4 h-4 text-blue-600" />
            2. Contact & Registered Address
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Official Email Address</label>
              <input
                type="email"
                value={company.email || ""}
                onChange={(e) => handleChange("email", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Contact Phone / Mobile</label>
              <input
                type="text"
                value={company.phone || ""}
                onChange={(e) => handleChange("phone", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-slate-700 font-semibold mb-1">Complete Address</label>
              <textarea
                rows={2}
                value={company.address || ""}
                onChange={(e) => handleChange("address", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">State</label>
              <input
                type="text"
                value={company.state || "Tamil Nadu"}
                onChange={(e) => handleChange("state", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">State Code</label>
                <input
                  type="text"
                  value={company.stateCode || "33"}
                  onChange={(e) => handleChange("stateCode", e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Place of Supply</label>
                <input
                  type="text"
                  value={company.placeOfSupply || "Vellore"}
                  onChange={(e) => handleChange("placeOfSupply", e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Banking & Prefixes */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-blue-600" />
            3. Banking Details & Document Numbering
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Bank Name</label>
              <input
                type="text"
                value={company.bankName || ""}
                onChange={(e) => handleChange("bankName", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Bank Account Number</label>
              <input
                type="text"
                value={company.bankAccountNo || ""}
                onChange={(e) => handleChange("bankAccountNo", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">IFSC Code</label>
              <input
                type="text"
                value={company.bankIfsc || ""}
                onChange={(e) => handleChange("bankIfsc", e.target.value.toUpperCase())}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono uppercase text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Bank Branch</label>
              <input
                type="text"
                value={company.bankBranch || ""}
                onChange={(e) => handleChange("bankBranch", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="md:col-span-2 pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Invoice Prefix</label>
                <input
                  type="text"
                  value={company.invoicePrefix || "TNS-"}
                  onChange={(e) => handleChange("invoicePrefix", e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Quotation Prefix</label>
                <input
                  type="text"
                  value={company.quotationPrefix || "TNQ-"}
                  onChange={(e) => handleChange("quotationPrefix", e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Gate Pass Prefix</label>
                <input
                  type="text"
                  value={company.gatePassPrefix || "TNGP-"}
                  onChange={(e) => handleChange("gatePassPrefix", e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <p className="sm:col-span-3 text-slate-600">
                Bills already made keep their numbers. New bills use the new prefix.
              </p>
            </div>

            {nextBill && (
              <div className="md:col-span-2 p-3 bg-blue-50/60 border border-blue-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Next bill number{nextBill.yearLabel ? ` (${nextBill.yearLabel})` : ""}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={nextBillNumber}
                    onChange={(e) => setNextBillNumber(e.target.value.replace(/[^\d]/g, ""))}
                    className="w-full max-w-[10rem] bg-white border border-slate-300 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <p className="text-slate-600">
                  The next bill will be{" "}
                  <span className="font-mono font-semibold text-slate-900">
                    {nextBill.prefix}
                    {String(Number(nextBillNumber || nextBill.nextNo) || nextBill.nextNo).padStart(4, "0")}
                  </span>
                  .{" "}
                  {nextBill.lastUsed > 0
                    ? `The last bill made is number ${nextBill.lastUsed}, so the number must be ${nextBill.lastUsed + 1} or more.`
                    : "No bill is made yet in this year."}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Section 4: Terms & Signatory */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-blue-600" />
            4. Terms, Legal Declarations & Signatory
          </h2>

          <div className="space-y-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Standard Terms & Conditions</label>
              <textarea
                rows={3}
                value={company.termsAndConditions || ""}
                onChange={(e) => handleChange("termsAndConditions", e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">Authorized Signatory Title</label>
              <input
                type="text"
                value={company.authorizedSignatoryTitle || "Authorised Signatory"}
                onChange={(e) => handleChange("authorizedSignatoryTitle", e.target.value)}
                className="w-full max-w-sm bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Bottom Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-slate-200">
          <Link
            href="/companies"
            className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
          >
            Cancel
          </Link>

          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? "Saving Changes..." : "Save Changes"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
