"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";

// ============================================================================
// Short messages at the top of the screen, instead of the browser's own pop-up:
// "Customer saved." goes away by itself, a problem stays until it is closed.
// ============================================================================

type Kind = "ok" | "problem";
interface Message {
  id: number;
  text: string;
  kind: Kind;
}
const EVENT = "tns-notice";
let next = 1;

/** Shows a message from anywhere in the app. */
export function say(text: string, kind: Kind = "ok") {
  window.dispatchEvent(new CustomEvent<Message>(EVENT, { detail: { id: next++, text, kind } }));
}

export function NoticeHost() {
  const [messages, setMessages] = useState<Message[]>([]);
  useEffect(() => {
    const add = (e: Event) => {
      const m = (e as CustomEvent<Message>).detail;
      // The same words twice are one message; a new save takes an old problem away
      setMessages((prev) => [...prev.filter((x) => x.text !== m.text && !(m.kind === "ok" && x.kind === "problem")), m].slice(-3));
      if (m.kind === "ok") window.setTimeout(() => setMessages((prev) => prev.filter((x) => x.id !== m.id)), 4000);
    };
    window.addEventListener(EVENT, add);
    return () => window.removeEventListener(EVENT, add);
  }, []);
  if (!messages.length) return null;
  return (
    <div className="fixed top-3 inset-x-3 z-[1250] flex flex-col items-center gap-2 pointer-events-none print:hidden">
      {messages.map((m) => (
        <div
          key={m.id}
          role={m.kind === "problem" ? "alert" : "status"}
          className={`pointer-events-auto flex w-fit max-w-lg items-center gap-3 rounded-xl border bg-white py-2 pl-4 pr-2 text-base shadow-lg ${m.kind === "problem" ? "border-rose-300 text-rose-800" : "border-emerald-300 text-emerald-900"}`}
        >
          {m.kind === "problem" ? <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
          <span className="whitespace-pre-line">{m.text}</span>
          <button type="button" onClick={() => setMessages((prev) => prev.filter((x) => x.id !== m.id))} aria-label="Close message" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100">
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
