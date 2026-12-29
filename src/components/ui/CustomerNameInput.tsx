"use client";

import React, { useId, useMemo, useRef, useState } from "react";
import { UserCheck } from "lucide-react";
import type { Customer } from "@/lib/types";

interface Props {
  customers: Customer[];
  value: string;
  /** Typing: the customer link is cleared by the parent unless the text still matches the picked customer. */
  onChange: (name: string) => void;
  /** Picking a saved customer from the suggestions. */
  onPick: (customer: Customer) => void;
  /** The saved customer currently linked to the form, if any. */
  pickedCustomerId?: string;
  placeholder?: string;
  required?: boolean;
  className?: string;
}

const MAX_SUGGESTIONS = 8;

/**
 * Customer name box: staff just type the name. Saved customers whose name or mobile matches pop up
 * underneath; picking one fills in the rest of the customer details. Arrow keys / Enter / Escape work.
 */
export default function CustomerNameInput({
  customers,
  value,
  onChange,
  onPick,
  pickedCustomerId,
  placeholder = "e.g. VIT University",
  required,
  className = "",
}: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (q.length < 1) return [];
    const digits = q.replace(/\D/g, "");
    return customers
      .filter((c) => c.isActive !== false)
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (digits.length >= 3 && String(c.mobile || "").includes(digits))
      )
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, MAX_SUGGESTIONS);
  }, [customers, value]);

  const picked = customers.find((c) => c.id === pickedCustomerId);
  const showList = open && suggestions.length > 0 && !(picked && picked.name === value);

  const choose = (c: Customer) => {
    onPick(c);
    setOpen(false);
  };

  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => {
          if (blurTimer.current) clearTimeout(blurTimer.current); // left and came straight back: stay open
          setOpen(true);
        }}
        onBlur={() => {
          blurTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (!showList) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, suggestions.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(suggestions[active]);
          } else if (e.key === "Escape") {
            e.preventDefault(); // closes the list only, not the page
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        required={required}
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        className={`w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100 ${className}`}
      />
      {picked && picked.name === value && (
        <div className="mt-1 flex items-center gap-1 text-sm text-emerald-700">
          <UserCheck className="w-4 h-4" /> Old customer, details filled in
        </div>
      )}
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl"
          onMouseDown={() => blurTimer.current && clearTimeout(blurTimer.current)}
        >
          {suggestions.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(c);
              }}
              onMouseMove={(e) => (e.movementX || e.movementY) && i !== active && setActive(i)}
              className={`px-3 py-2.5 cursor-pointer ${i === active ? "bg-blue-50" : "hover:bg-slate-50"}`}
            >
              <div className="text-base text-slate-900">{c.name}</div>
              <div className="text-sm text-slate-500">
                {[c.mobile, c.gstin, c.billingAddress].filter(Boolean).join(" · ")}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
