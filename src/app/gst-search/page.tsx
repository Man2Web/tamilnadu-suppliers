"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Copy, ExternalLink, Loader2, Search, ShieldCheck, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { ROUTE_PERMISSIONS } from "@/lib/auth/routePermissions";
import { checkGstin, GST_PORTAL_SEARCH_URL, type GstinCheck } from "@/lib/utils/gstin";

interface GstMatch {
  source: "CUSTOMER" | "VENDOR" | "COMPANY";
  id: string;
  name: string;
  gstin: string;
  phone?: string | null;
  address?: string | null;
  href: string;
  check: GstinCheck;
}

const SOURCE_BADGE: Record<GstMatch["source"], { label: string; cls: string }> = {
  CUSTOMER: { label: "Customer", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  VENDOR: { label: "Vendor", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  COMPANY: { label: "Our company", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
};

const looksLikeGstin = (s: string) => /^[0-9]{2}[A-Z0-9]{13}$/.test(s.toUpperCase().replace(/\s+/g, ""));

export default function GstSearchPage() {
  return (
    <Suspense fallback={<div className="py-10 text-center text-xs text-slate-400">Loading…</div>}>
      <GstSearchFromUrl />
    </Suspense>
  );
}

function GstSearchFromUrl() {
  const q = useSearchParams().get("q") || "";
  return <GstSearchScreen key={q} initialQuery={q} />;
}

function GstSearchScreen({ initialQuery }: { initialQuery: string }) {
  const { hasPermission, loading: authLoading } = useAuth();
  const canSearch = ROUTE_PERMISSIONS.gstSearch.some((p) => hasPermission(p));

  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<{ for: string; matches: GstMatch[]; portalUrl: string; error?: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const trimmed = query.trim();
  const isGstin = looksLikeGstin(trimmed);
  const gstin = isGstin ? trimmed.toUpperCase().replace(/\s+/g, "") : "";
  // The format / check-digit test runs instantly in the browser; the server adds matching records.
  const check = useMemo(() => (isGstin ? checkGstin(gstin) : null), [isGstin, gstin]);
  const loading = trimmed.length >= 2 && result?.for !== trimmed;

  useEffect(() => {
    if (trimmed.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`/api/gst-search?q=${encodeURIComponent(trimmed)}`, { credentials: "include" })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (cancelled) return;
          if (!res.ok) {
            setResult({ for: trimmed, matches: [], portalUrl: GST_PORTAL_SEARCH_URL, error: data.error || "GST search failed." });
            return;
          }
          setResult({ for: trimmed, matches: Array.isArray(data.matches) ? data.matches : [], portalUrl: data.portalUrl || GST_PORTAL_SEARCH_URL });
        })
        .catch(() => !cancelled && setResult({ for: trimmed, matches: [], portalUrl: GST_PORTAL_SEARCH_URL, error: "GST search failed. Check the connection." }));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  const current = result && result.for === trimmed ? result : null;
  const portalUrl = current?.portalUrl || GST_PORTAL_SEARCH_URL;

  const copyAndOpenPortal = async () => {
    if (gstin) {
      try {
        await navigator.clipboard.writeText(gstin);
        setCopied(true);
        setTimeout(() => setCopied(false), 4000);
      } catch {
        /* clipboard not available: the user can still type it */
      }
    }
    window.open(portalUrl, "_blank", "noopener,noreferrer");
  };

  // Wait for the sign-in check before deciding access, so nobody sees a false "no permission" message.

  if (authLoading) return <div className="py-12 text-center text-xs text-slate-400">Loading…</div>;

  if (!canSearch) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800">
        You do not have permission to use GST search.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
          <ShieldCheck className="w-6 h-6 text-blue-600" />
          GST Search
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Type a GSTIN to check it and find which customer, vendor or our company has it, or type a name to see their GSTIN.
        </p>
      </div>

      <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="GSTIN (e.g. 33AAAAA0000A1Z5) or customer / vendor name"
            aria-label="GSTIN or name"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-10 pr-3 py-2.5 text-sm font-mono placeholder:font-sans"
          />
        </div>
        {trimmed.length > 0 && trimmed.length < 2 && <p className="text-[11px] text-slate-500 mt-2">Type at least 2 characters.</p>}
        {!isGstin && /^[0-9]{2}[A-Za-z]/.test(trimmed) && trimmed.replace(/\s+/g, "").length < 15 && (
          <p className="text-[11px] text-slate-500 mt-2">A GSTIN has 15 characters ({trimmed.replace(/\s+/g, "").length} typed).</p>
        )}
      </div>

      {check && (
        <div className={`rounded-xl border p-4 text-xs space-y-3 ${check.isValid ? "bg-emerald-50/60 border-emerald-200" : "bg-rose-50 border-rose-200"}`}>
          <div className="flex items-start gap-2">
            {check.isValid ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <XCircle className="w-5 h-5 text-rose-600 shrink-0" />}
            <div>
              <div className={`text-sm font-bold ${check.isValid ? "text-emerald-800" : "text-rose-800"}`}>
                {check.isValid ? "This GSTIN is correctly formed" : "This GSTIN is not valid"}
              </div>
              <div className="font-mono text-slate-700">{check.gstin}</div>
              {check.problem && <div className="text-rose-800 mt-1">{check.problem}</div>}
            </div>
          </div>
          {check.isValidFormat && (
            <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <dt className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">State</dt>
                <dd className="text-slate-900 font-semibold">
                  {check.stateName || "Unknown"} <span className="font-mono text-slate-500">({check.stateCode})</span>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">PAN</dt>
                <dd className="text-slate-900 font-mono font-semibold">{check.pan}</dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Holder type</dt>
                <dd className="text-slate-900 font-semibold">{check.holderType}</dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Registration no. under this PAN</dt>
                <dd className="text-slate-900 font-mono font-semibold">{check.registrationNumber}</dd>
              </div>
            </dl>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1 border-t border-slate-200/70">
            <p className="text-slate-600 flex-1">
              This check is done on this computer. To see the registered business name and whether the registration is active, look it up on the
              GST portal (it asks for a captcha).
            </p>
            <button
              type="button"
              onClick={copyAndOpenPortal}
              className="text-xs font-semibold px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 whitespace-nowrap self-start"
            >
              {copied ? <Copy className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
              {copied ? "GSTIN copied, paste it on the portal" : "Copy GSTIN & open GST portal"}
            </button>
          </div>
        </div>
      )}

      {trimmed.length >= 2 && (
        <div className="bg-white rounded-xl overflow-x-auto border border-slate-200 shadow-sm">
          <div className="px-3 py-2 border-b border-slate-200 text-[11px] uppercase tracking-wider font-semibold text-slate-600 bg-slate-50">
            {isGstin ? "Records with this GSTIN" : "Customers, vendors and companies with a GSTIN"}
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 uppercase tracking-wider text-[11px]">
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3">GSTIN</th>
                <th className="py-3 px-3">State</th>
                <th className="py-3 px-3">Phone</th>
                <th className="py-3 px-3">Address</th>
                <th className="py-3 px-3 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Searching…
                  </td>
                </tr>
              ) : current?.error ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-rose-700">
                    {current.error}
                  </td>
                </tr>
              ) : !current || current.matches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    {isGstin ? "No customer, vendor or company of ours has this GSTIN." : "No customer, vendor or company with a GSTIN matches this name."}
                  </td>
                </tr>
              ) : (
                current.matches.map((m) => (
                  <tr key={`${m.source}-${m.id}`} className="hover:bg-slate-50">
                    <td className="py-3 px-3">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${SOURCE_BADGE[m.source]?.cls || ""}`}>{SOURCE_BADGE[m.source]?.label || m.source}</span>
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-900">{m.name}</td>
                    <td className="py-3 px-3">
                      <span className="font-mono inline-flex items-center gap-1">
                        {m.gstin}
                        {m.check?.isValid ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-label="Valid format" />
                        ) : (
                          <span title={m.check?.problem}>
                            <XCircle className="w-3.5 h-3.5 text-rose-600" aria-label={m.check?.problem || "Invalid"} />
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-700">{m.check?.stateName || "—"}</td>
                    <td className="py-3 px-3 text-slate-700">{m.phone || "—"}</td>
                    <td className="py-3 px-3 text-slate-600 max-w-xs truncate" title={m.address || ""}>
                      {m.address || "—"}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Link href={m.href} className="text-blue-600 hover:underline font-semibold">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {trimmed.length < 2 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-1.5">
          <p className="font-semibold text-slate-800">How a GSTIN is made</p>
          <p>
            <span className="font-mono">33</span> state code · <span className="font-mono">AAAAA0000A</span> PAN of the business ·{" "}
            <span className="font-mono">1</span> registration number · <span className="font-mono">Z</span> fixed letter ·{" "}
            <span className="font-mono">5</span> check character.
          </p>
          <p>
            The check character catches most typing mistakes. For the registered name and status, use the{" "}
            <a href={GST_PORTAL_SEARCH_URL} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
              GST portal taxpayer search
            </a>
            .
          </p>
        </div>
      )}
    </div>
  );
}
