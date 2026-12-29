"use client";

import { say } from "@/components/ui/Notice";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { isComposing } from "@/components/layout/composing";

// ============================================================================
// The company this phone or computer works in, for every screen. Bills, quotations, customers, payments and the
// figures on Home are of this company only. Switched at the top of the menu, like in Geetha Timbers.
// ============================================================================

export interface CompanyChoice {
  id: string;
  name: string;
  isActive: boolean;
  isMain: boolean;
  logoUrl: string | null;
}

interface CompanyContextType {
  /** Null until it is loaded. */
  current: CompanyChoice | null;
  companies: CompanyChoice[];
  switching: boolean;
  /** Changes the company and opens a page fresh, so nothing of the other company stays on the screen. */
  switchTo: (id: string, goTo?: string) => Promise<void>;
}

const CompanyContext = createContext<CompanyContextType>({ current: null, companies: [], switching: false, switchTo: async () => undefined });
export const useCompany = () => useContext(CompanyContext);

const ask = async () => {
  const res = await fetch("/api/company", { credentials: "include", cache: "no-store" });
  if (!res.ok) throw new Error(`The company list answered ${res.status}`);
  return (await res.json()) as { current: CompanyChoice | null; companies: CompanyChoice[] };
};

export function CompanyProvider({ children }: { children: React.ReactNode }) {
  const { currentUser } = useAuth();
  const userId = currentUser?.id;
  const [state, setState] = useState<{ current: CompanyChoice | null; companies: CompanyChoice[] }>({ current: null, companies: [] });
  const [switching, setSwitching] = useState(false);
  const here = useRef<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let gone = false;
    let again: number | undefined;
    // Keeps trying while the internet is weak: a new bill must know its company
    const load = () =>
      ask()
        .then((d) => {
          if (gone) return;
          here.current = d.current?.id || null;
          setState(d);
        })
        .catch(() => {
          if (!gone) again = window.setTimeout(load, 3000);
        });
    load();
    // Switched in another tab: this one opens fresh too. A bill being typed stays, it keeps its own company.
    const back = () => {
      if (document.visibilityState !== "visible" || !here.current || isComposing(window.location.pathname)) return;
      ask()
        .then((d) => !gone && d.current && d.current.id !== here.current && window.location.assign("/dashboard"))
        .catch(() => undefined);
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      gone = true;
      window.clearTimeout(again);
      document.removeEventListener("visibilitychange", back);
    };
  }, [userId]);

  const switchTo = useCallback(async (id: string, goTo = "/dashboard") => {
    setSwitching(true);
    try {
      const res = await fetch("/api/company", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Could not switch the company. Try again.");
      window.location.assign(goTo);
    } catch (e) {
      setSwitching(false);
      say(e instanceof TypeError ? "No internet. Could not switch the company." : (e as Error).message, "problem");
    }
  }, []);

  const value = useMemo(() => ({ ...state, switching, switchTo }), [state, switching, switchTo]);
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}
