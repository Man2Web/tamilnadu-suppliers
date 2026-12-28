"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FileClock } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { KEEP_PREFIX, forgetOldCopies } from "@/lib/utils/typedCopies";

// ============================================================================
// Keeps a copy of a half-typed bill or quotation on this computer or phone, so a
// refresh, a wrong Back press or a closed browser does not lose the work. When the
// page is opened again the person is asked once: continue, or throw it away.
// ============================================================================

interface Copy<T> {
  at: number;
  about: string;
  data: T;
  /** Save was pressed and no answer came back: it may be saved already. */
  sending?: boolean;
}

export function useTypedCopy<T>({ name, data, about, worthKeeping }: { name: "bill" | "quotation"; data: T; about: string; worthKeeping: boolean }) {
  const { currentUser } = useAuth();
  const key = currentUser ? `${KEEP_PREFIX}${name}_${currentUser.id}` : null;
  const [found, setFound] = useState<Copy<T> | null>(null);
  const finished = useRef(false);
  const latest = useRef<Copy<T> | null>(null);
  const text = useMemo(() => JSON.stringify(data), [data]);

  const write = useCallback(() => {
    if (!key || finished.current || !latest.current) return;
    try {
      localStorage.setItem(key, JSON.stringify(latest.current));
    } catch {
      // private window or full storage: the form works as before, only without the copy
    }
  }, [key]);

  // Is there a copy from before?
  useEffect(() => {
    if (!key) return;
    forgetOldCopies();
    try {
      const kept = JSON.parse(localStorage.getItem(key) || "null") as Copy<T> | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (kept?.data) setFound(kept);
    } catch {
      localStorage.removeItem(key);
    }
  }, [key]);

  // Keep the copy up to date while typing; at once when the page is hidden or closed
  useEffect(() => {
    if (!worthKeeping) return;
    latest.current = { at: Date.now(), about, data: JSON.parse(text) as T };
    const t = window.setTimeout(write, 400);
    return () => window.clearTimeout(t);
  }, [text, about, worthKeeping, write]);
  useEffect(() => {
    const now = () => document.visibilityState === "hidden" && write();
    window.addEventListener("pagehide", write);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.removeEventListener("pagehide", write);
      document.removeEventListener("visibilitychange", now);
      write(); // left by a link inside the app
    };
  }, [write]);

  const forget = useCallback(() => {
    if (key) localStorage.removeItem(key);
    latest.current = null;
    setFound(null);
  }, [key]);

  return {
    /** Not shown any more once something new is typed. */
    found: worthKeeping ? null : found,
    take: () => {
      setFound(null);
      return found?.data ?? null;
    },
    /** Threw it away: start with an empty page. */
    forget,
    /** Saved: nothing is left to keep. (Cancel keeps the copy: it may be a wrong press.) */
    done: () => {
      finished.current = true;
      forget();
    },
    /** Save was pressed; true until an answer comes back. */
    sending: (on: boolean) => {
      if (!latest.current) return;
      latest.current = { ...latest.current, sending: on };
      write();
    },
  };
}

export function UnfinishedCopy<T>({ word, listHref, found, onContinue, onThrowAway }: { word: string; listHref: string; found: Copy<T> | null; onContinue: () => void; onThrowAway: () => void }) {
  if (!found) return null;
  const when = new Date(found.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return (
    <section role="region" aria-label={`Unfinished ${word}`} className="mb-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center gap-4">
      <FileClock className="w-6 h-6 shrink-0 text-blue-600" strokeWidth={1.75} aria-hidden="true" />
      <div className="flex-1 min-w-56">
        <h2 className="text-base font-semibold text-slate-900">You did not finish a {word}</h2>
        <p className="text-base text-slate-600">
          {found.about} · {when}
        </p>
        {found.sending && (
          <p className="mt-1 text-base text-amber-800">
            You pressed Save, but the internet stopped. It may be saved already:{" "}
            <Link href={listHref} className="underline">
              look in the list first
            </Link>
            .
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onThrowAway} className="h-11 px-4 rounded-lg border border-slate-300 bg-white text-base text-slate-700">
          Throw it away
        </button>
        <button type="button" onClick={onContinue} className="h-11 px-5 rounded-lg bg-blue-700 text-base font-semibold text-white">
          Continue
        </button>
      </div>
    </section>
  );
}
