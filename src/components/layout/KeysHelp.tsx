"use client";

import Link from "next/link";
import { X } from "lucide-react";

/** The small sign beside a button that tells its key. Only on a computer: a phone has no keys. */
export function KeyHint({ children, className = "" }: { children: string; className?: string }) {
  return (
    <kbd aria-hidden="true" className={`hidden lg:pointer-fine:inline font-sans text-xs font-medium px-1.5 py-px rounded border border-current opacity-60 whitespace-nowrap ${className}`}>
      {children}
    </kbd>
  );
}

const KEYS: { name: string; keys: [string, string][] }[] = [
  {
    name: "On every page",
    keys: [
      ["Alt + 1, 2, 3 …", "Open the menu page with that number"],
      ["Ctrl + S", "Save"],
      ["Esc", "Close, or go back"],
      ["Tab", "Next box or button"],
      ["Enter", "Next box, or press the button"],
      ["/", "Search"],
    ],
  },
  {
    name: "In a list",
    keys: [
      ["↓ and ↑", "Go down and up the list"],
      ["Enter", "Open"],
      ["A, B, 1, 2 …", "Just type to search"],
      ["← and →", "Change the tab"],
      ["Ctrl + P", "Print this one"],
    ],
  },
  {
    name: "In a bill or quotation",
    keys: [
      ["Ctrl + E", "Edit it"],
      ["Ctrl + P", "Print it"],
      ["Enter", "Same box of the next item"],
      ["↓ and ↑", "Item below or above"],
      ["Enter with no item", "Items are done, go to the charges"],
      ["Ctrl + D", "Remove this item"],
    ],
  },
];

export function KeysList() {
  return (
    <div className="grid gap-x-8 gap-y-5 md:grid-cols-3">
      {KEYS.map((g) => (
        <section key={g.name}>
          <h3 className="text-base font-semibold text-slate-900 pb-1 border-b border-slate-200">{g.name}</h3>
          <dl className="mt-2 space-y-2.5">
            {g.keys.map(([key, does]) => (
              <div key={key}>
                <dt>
                  <kbd className="font-sans text-sm font-medium text-slate-900 px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50">{key}</kbd>
                </dt>
                <dd className="mt-0.5 text-base text-slate-700">{does}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export default function KeysHelp({ onClose }: { onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="keys-title" className="fixed inset-0 z-[1100] bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto overscroll-contain" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-4xl my-6 bg-white rounded-xl shadow-xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id="keys-title" className="text-xl font-semibold text-slate-900">Keyboard keys</h2>
          <button type="button" autoFocus onClick={onClose} aria-label="Close" className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <KeysList />
        <p className="mt-5 text-base text-slate-600">
          Your own keys for pages, like Ctrl + B for New bill:{" "}
          <Link href="/settings/shortcuts" onClick={onClose} className="font-medium text-blue-700 hover:underline">Shortcuts</Link>
        </p>
      </div>
    </div>
  );
}
