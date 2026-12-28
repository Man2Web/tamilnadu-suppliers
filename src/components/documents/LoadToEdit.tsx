"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";

/** Loads what will be edited, then shows the form. If it cannot be edited, says why and shows the way back. */
export default function LoadToEdit<T>({ load, backHref, children }: { load: (get: (url: string) => Promise<unknown>) => Promise<T>; backHref: string; children: (data: T) => React.ReactNode }) {
  const { fetchWithAuth } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let on = true;
    const get = async (url: string) => {
      const res = await fetchWithAuth(url);
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Could not load it. Check the internet and try again.");
      return body;
    };
    load(get)
      .then((d) => on && setData(d))
      .catch((e) => on && setError(e?.message || "Could not load it. Check the internet and try again."));
    return () => {
      on = false;
    };
  }, [load, fetchWithAuth]);

  if (error) {
    return (
      <div className="max-w-xl mx-auto mt-10 bg-white border border-slate-200 rounded-xl p-6 text-center">
        <p role="alert" className="text-lg text-slate-900">{error}</p>
        <Link href={backHref} className="mt-4 inline-flex items-center h-11 px-6 rounded-lg bg-blue-700 text-white text-base font-semibold">
          Go back
        </Link>
      </div>
    );
  }
  if (!data) {
    return (
      <p role="status" className="mt-16 flex items-center justify-center gap-2 text-base text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> Loading…
      </p>
    );
  }
  return <>{children(data)}</>;
}
