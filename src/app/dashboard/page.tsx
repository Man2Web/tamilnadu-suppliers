"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardPlus, FilePlus2, IndianRupee, PackageCheck } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import BooksHome from "@/components/books/BooksHome";
import GoodsWork, { useGoodsWork } from "@/components/home/GoodsWork";
import { BILL_VIEW, QUOTE_VIEW } from "@/components/layout/menuLinks";

// ============================================================================
// Home, the same for everybody: the four things staff do all day, then the goods to send and to come back
// (late, today, tomorrow). The owner and admins see the money below that.
// ============================================================================

/** Shown when the app sent the user here from a page their account cannot open. */
function AccessDeniedNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") !== "access_denied") return;
    // The address is only readable in the browser
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShow(true);
    window.history.replaceState(null, "", "/dashboard");
  }, []);
  if (!show) return null;
  return (
    <div role="alert" className="flex items-start justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900">
      <span>Your account cannot open that page. Ask the owner to give you access.</span>
      <button type="button" onClick={() => setShow(false)} className="shrink-0 font-medium underline">
        OK
      </button>
    </div>
  );
}

export default function HomePage() {
  const { hasPermission, loading, isAdmin } = useAuth();
  const can = (perms: string[]) => perms.some((p) => hasPermission(p as Parameters<typeof hasPermission>[0]));
  const seesGoods = !loading && can([...QUOTE_VIEW, ...BILL_VIEW]);
  const { work, error, retry } = useGoodsWork(1, seesGoods);

  if (loading) return <p role="status" className="py-16 text-center text-base text-slate-600">Loading…</p>;

  const jobs = [
    { name: "New quotation", href: "/quotations/create", icon: ClipboardPlus, show: can(["quotations:create"]) },
    { name: "New bill", href: "/bills/create", icon: FilePlus2, show: can(["bills:create"]) },
    { name: "Goods came back", href: "/bills?show=out", icon: PackageCheck, show: can(BILL_VIEW) },
    { name: "Take payment", href: "/finance/payments", icon: IndianRupee, show: can(["payments:record"]) },
  ].filter((j) => j.show);

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 pb-16">
      <AccessDeniedNotice />
      <div>
        <h1>Home</h1>
        <p className="text-base text-slate-600">
          {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}
        </p>
      </div>

      {jobs.length > 0 && (
        <nav aria-label="Start a job" className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          {jobs.map(({ name, href, icon: Icon }) => (
            <Link key={href} href={href} className="flex items-center gap-3 min-h-16 px-4 py-2 rounded-xl bg-white border border-slate-300 hover:border-[var(--brand)] text-base sm:text-lg font-semibold text-slate-900 leading-tight">
              <Icon className="w-6 h-6 shrink-0 text-[var(--tint)]" strokeWidth={1.75} aria-hidden="true" />
              {name}
            </Link>
          ))}
        </nav>
      )}

      {seesGoods &&
        (error ? (
          <p role="alert" className="bg-white border border-slate-200 rounded-xl p-5 text-base text-rose-700">
            {error}{" "}
            <button type="button" onClick={retry} className="font-semibold underline">Try again</button>
          </p>
        ) : !work ? (
          <p role="status" className="bg-white border border-slate-200 rounded-xl p-5 text-base text-slate-600">Loading the goods list…</p>
        ) : (
          <GoodsWork work={work} limit={5} when="today or tomorrow" />
        ))}

      {isAdmin && <BooksHome />}
    </div>
  );
}
