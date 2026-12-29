"use client";

import React, { useEffect, useRef, useState } from "react";
import { Building2, Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { useCompany, type CompanyChoice } from "./CompanyContext";

/** The company's own logo; the main company uses the shop's sign; a company without one gets a small building. */
export function CompanyMark({ company, className }: { company: CompanyChoice | null; className: string }) {
  if (company && !company.logoUrl && !company.isMain) {
    return (
      <span className="w-9 h-8 shrink-0 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
        <Building2 className="w-5 h-5" strokeWidth={1.75} />
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={company?.logoUrl || "/brand/mark.png"} alt="" className={`${className} max-w-12 object-contain`} />;
}

/**
 * Switch company, like in Geetha Timbers: the logo and name at the top are the button (with a ⇅), and a press lists the
 * companies with a tick on the open one. Only for two companies or more: with one, `children` is shown as it is.
 */
export function CompanySwitcher({ children, className = "", panelClass = "" }: { children: React.ReactNode; className?: string; panelClass?: string }) {
  const { current, companies, switching, switchTo } = useCompany();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') || [])];
    items().find((b) => b.getAttribute("aria-checked") === "true")?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Tab") return setOpen(false);
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!step) {
        setOpen(false);
        return box.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
      const list = items();
      list[(list.indexOf(document.activeElement as HTMLButtonElement) + step + list.length) % list.length]?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  if (!current || companies.length < 2) return <>{children}</>;
  return (
    <div ref={box} className="relative min-w-0 w-full">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Company: ${current.name}. Switch company`}
        disabled={switching}
        onClick={() => setOpen(!open)}
        className={`w-full min-w-0 flex items-center gap-2 text-left ${className} ${open ? "bg-black/5" : ""}`}
      >
        <span className="flex-1 min-w-0">{children}</span>
        {switching ? <Loader2 className="w-4 h-4 shrink-0 animate-spin text-slate-500" /> : <ChevronsUpDown className="w-4 h-4 shrink-0 text-slate-500" strokeWidth={2} />}
      </button>
      {open && (
        <div role="menu" aria-label="Switch company" className={`absolute z-50 left-0 top-full mt-1.5 w-72 max-w-[calc(100vw-2rem)] max-h-[70dvh] overflow-y-auto overscroll-contain bg-white rounded-xl p-1.5 shadow-[var(--shadow-float)] ${panelClass}`}>
          <p className="px-2.5 pt-1 pb-1.5 text-sm font-medium text-slate-500">Switch company</p>
          {companies.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={c.id === current.id}
              onClick={() => {
                setOpen(false);
                if (c.id !== current.id) void switchTo(c.id);
              }}
              className="w-full min-h-12 lg:min-h-11 px-2.5 py-2 flex items-center gap-2.5 rounded-lg text-left text-base text-slate-900 hover:bg-slate-100 focus-visible:bg-slate-100"
            >
              <Building2 className="w-[18px] h-[18px] shrink-0 text-slate-500" strokeWidth={1.75} />
              <span className="flex-1 min-w-0 break-words leading-snug">
                {c.name}
                {!c.isActive && <span className="text-slate-500"> (switched off)</span>}
              </span>
              {c.id === current.id && <Check className="w-[18px] h-[18px] shrink-0 text-blue-700" strokeWidth={2.5} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
