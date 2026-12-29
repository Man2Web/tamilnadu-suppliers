"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Keyboard, Loader2, Plus, Trash2, X } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";
import { shortcutTargets, type ShortcutTarget } from "@/components/layout/menuLinks";
import { KeysList } from "@/components/layout/KeysHelp";
import { rememberMyShortcuts } from "@/components/layout/useMyShortcuts";
import {
  effectiveShortcuts,
  freeKeys,
  keyProblem,
  readSavedShortcuts,
  shortcutHint,
  type UserShortcut,
} from "@/lib/shortcuts";

// ============================================================================
// Settings -> Shortcuts: each person picks their own Ctrl + letter for the pages they use most.
// Every change is saved at once. The standard ones (Ctrl+Q New quotation, Ctrl+B New bill)
// show until the person changes something.
// ============================================================================

const fieldCls =
  "w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-100";
const labelCls = "block text-base text-slate-800 mb-1.5";

/** The menu pages as a dropdown, under their menu headings. */
function PageOptions({ targets }: { targets: ShortcutTarget[] }) {
  const groups: { name: string; items: ShortcutTarget[] }[] = [];
  for (const t of targets) {
    const g = groups.find((x) => x.name === t.group);
    if (g) g.items.push(t);
    else groups.push({ name: t.group, items: [t] });
  }
  return (
    <>
      {groups.map((g) =>
        g.items.length === 1 && g.items[0].name === g.name ? (
          <option key={g.name} value={g.items[0].href}>
            {g.items[0].name}
          </option>
        ) : (
          <optgroup key={g.name} label={g.name}>
            {g.items.map((t) => (
              <option key={t.href} value={t.href}>
                {t.name}
              </option>
            ))}
          </optgroup>
        )
      )}
    </>
  );
}

export default function ShortcutsPage() {
  const { currentUser, hasPermission, isAdmin, isSuperAdmin, loading: authLoading } = useAuth();
  const userId = currentUser?.id || "";

  // Pages this person can open from their own menu
  const targets = useMemo(
    () => shortcutTargets({ isAdmin, isSuperAdmin, hasPermission: (p) => hasPermission(p) }),
    [isAdmin, isSuperAdmin, hasPermission]
  );
  const pageName = (href: string) => targets.find((t) => t.href === href)?.name || href;

  // null = never saved: the standard shortcuts apply
  const [saved, setSaved] = useState<UserShortcut[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [newKey, setNewKey] = useState("");
  const [newHref, setNewHref] = useState("");

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetch("/api/shortcuts", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load your shortcuts.");
        setSaved(readSavedShortcuts(data.shortcuts));
        setLoaded(true);
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message || "Could not load your shortcuts."));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // A saved shortcut to a page this person can no longer open does nothing, so it is not shown (and goes at the next save)
  const rows = useMemo(
    () => effectiveShortcuts(saved).filter((s) => targets.some((t) => t.href === s.href)),
    [saved, targets]
  );
  const lettersLeft = freeKeys(rows);
  const typedKey = newKey.trim().toLowerCase();
  const keyMessage = typedKey ? keyProblem(typedKey, rows, pageName) : null;

  const save = async (next: UserShortcut[] | null, done: string) => {
    if (saving) return false;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/shortcuts", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcuts: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save your shortcuts.");
      const stored = readSavedShortcuts(data.shortcuts);
      setSaved(stored);
      // The buttons' key hints and the keyboard follow at once
      if (userId) rememberMyShortcuts(userId, stored);
      setNotice(done);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your shortcuts.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = keyProblem(typedKey, rows, pageName);
    if (problem) {
      setError(problem);
      return;
    }
    if (!newHref) {
      setError(`Choose the page ${shortcutHint(typedKey)} opens.`);
      return;
    }
    const ok = await save([...rows, { key: typedKey, href: newHref }], `Saved. ${shortcutHint(typedKey)} now opens ${pageName(newHref)}.`);
    if (ok) {
      setNewKey("");
      setNewHref("");
    }
  };

  const changePage = (key: string, href: string) =>
    save(
      rows.map((s) => (s.key === key ? { ...s, href } : s)),
      `Saved. ${shortcutHint(key)} now opens ${pageName(href)}.`
    );

  const remove = (key: string) =>
    save(
      rows.filter((s) => s.key !== key),
      `${shortcutHint(key)} is removed.`
    );

  const backToStandard = () => save(null, "The standard shortcuts are back.");

  if (authLoading || (!loaded && !loadError)) {
    return (
      <div className="py-16 text-center text-base text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin inline mr-2" /> Loading…
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto pb-12 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2.5">
          <Keyboard className="w-7 h-7 text-blue-700" strokeWidth={1.75} />
          Shortcuts
        </h1>
        <p className="text-base text-slate-600 mt-1">
          Hold <kbd className="font-mono px-1.5 py-px rounded border border-slate-300 bg-slate-50">Ctrl</kbd> and press a letter to
          open a page at once. These are your own. Other people set theirs.
        </p>
      </div>

      {loadError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-base text-rose-800" role="alert">
          {loadError}
        </div>
      )}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-base text-rose-800 flex items-start justify-between gap-3" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Close message" className="p-1 text-rose-700 hover:text-rose-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {notice && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-base text-emerald-800 flex items-start justify-between gap-3" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Close message" className="p-1 text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loaded && (
        <>
          {/* The list */}
          <section className="bg-white border border-slate-200 rounded-xl">
            <h2 className="text-lg font-semibold text-slate-900 px-5 pt-4 pb-2">Your shortcuts</h2>
            {rows.length === 0 ? (
              <p className="px-5 pb-5 text-base text-slate-600">No shortcuts. Add one below.</p>
            ) : (
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {rows.map((s) => (
                  <li key={s.key} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <kbd className="min-w-24 text-center text-base font-mono font-semibold px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-slate-900">
                      Ctrl + {s.key.toUpperCase()}
                    </kbd>
                    <span className="text-base text-slate-500">opens</span>
                    <select
                      value={s.href}
                      onChange={(e) => changePage(s.key, e.target.value)}
                      disabled={saving}
                      aria-label={`Page ${shortcutHint(s.key)} opens`}
                      className={`${fieldCls} flex-1 min-w-56 w-auto disabled:opacity-60`}
                    >
                      <PageOptions targets={targets} />
                    </select>
                    <button
                      type="button"
                      onClick={() => remove(s.key)}
                      disabled={saving}
                      className="inline-flex items-center gap-2 h-11 px-4 rounded-lg border border-slate-300 bg-white text-base text-slate-700 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 disabled:opacity-60 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" /> Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="px-5 py-3 border-t border-slate-100 text-sm text-slate-500">
              {saved === null ? (
                "These are the standard shortcuts."
              ) : (
                <button type="button" onClick={backToStandard} disabled={saving} className="text-blue-700 underline hover:text-blue-900 disabled:opacity-60">
                  Use the standard shortcuts again (Ctrl + Q New quotation, Ctrl + B New bill)
                </button>
              )}
            </div>
          </section>

          {/* Add one */}
          {lettersLeft.length === 0 ? (
            <p className="text-base text-slate-600">All the letters you can use are taken. Remove one to add another.</p>
          ) : (
            <form onSubmit={add} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-lg font-semibold text-slate-900">Add a shortcut</h2>
              <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-4">
                <div>
                  <label className={labelCls} htmlFor="sc-key">
                    Letter
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-base text-slate-600 whitespace-nowrap">Ctrl +</span>
                    <input
                      id="sc-key"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      value={newKey.toUpperCase()}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        setNewKey(e.target.value.slice(-1));
                        setError(null);
                      }}
                      aria-invalid={Boolean(keyMessage)}
                      aria-describedby="sc-key-help"
                      className={`${fieldCls} w-16 text-center font-mono text-lg uppercase ${keyMessage ? "border-rose-400" : ""}`}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls} htmlFor="sc-page">
                    Opens
                  </label>
                  <select id="sc-page" value={newHref} onChange={(e) => setNewHref(e.target.value)} className={fieldCls}>
                    <option value="">Choose a page</option>
                    <PageOptions targets={targets} />
                  </select>
                </div>
              </div>
              <div id="sc-key-help" aria-live="polite">
                {keyMessage ? (
                  <p className="text-base text-rose-700">{keyMessage}</p>
                ) : (
                  <p className="text-sm text-slate-600">
                    Letters you can use: <span className="font-mono font-semibold text-slate-900">{lettersLeft.map((k) => k.toUpperCase()).join(", ")}</span>.
                    Other letters belong to the browser (for example Ctrl + C copies and Ctrl + P prints).
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={saving || Boolean(keyMessage)}
                className="inline-flex items-center gap-2 h-12 px-8 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-lg font-medium disabled:opacity-60 transition-colors"
              >
                {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
                {saving ? "Saving…" : "Add shortcut"}
              </button>
            </form>
          )}
        </>
      )}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-lg font-semibold text-slate-900 mb-3">Keys that always work</h2>
        <KeysList />
      </section>
    </div>
  );
}
