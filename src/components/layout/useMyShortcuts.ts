"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { effectiveShortcuts, hintForHref, readSavedShortcuts, type UserShortcut } from "@/lib/shortcuts";

// ============================================================================
// The signed-in person's keyboard shortcuts (Settings -> Shortcuts), loaded once and shared by the
// keyboard handler, the Navbar buttons, the top menu and the dashboard. Saving on the Shortcuts page
// updates every one of them at once.
// ============================================================================

interface ShortcutState {
  userId: string | null;
  /** Their own list; null = never saved, so the standard ones apply. */
  saved: UserShortcut[] | null;
  loaded: boolean;
}

let state: ShortcutState = { userId: null, saved: null, loaded: false };
let loadingFor: string | null = null;
const listeners = new Set<() => void>();

function setState(next: ShortcutState) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => state;

function load(userId: string) {
  if ((state.userId === userId && state.loaded) || loadingFor === userId) return;
  loadingFor = userId;
  if (state.userId !== userId) setState({ userId, saved: null, loaded: false });
  fetch("/api/shortcuts", { credentials: "include", cache: "no-store" })
    .then(async (res) => {
      if (state.userId !== userId) return;
      // Not allowed yet (for example a new password must be set first): ask again on the next page
      if (res.status === 401 || res.status === 403) return;
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (state.userId !== userId) return;
      setState({ userId, saved: readSavedShortcuts(data?.shortcuts), loaded: true });
    })
    .catch(() => {
      // Offline or the server is busy: the standard shortcuts still work
      if (state.userId === userId) setState({ userId, saved: null, loaded: true });
    })
    .finally(() => {
      if (loadingFor === userId) loadingFor = null;
    });
}

/** After the Shortcuts page saves: every button hint and the keyboard use the new list at once. */
export function rememberMyShortcuts(userId: string, saved: UserShortcut[] | null) {
  setState({ userId, saved, loaded: true });
}

export function useMyShortcuts() {
  const { currentUser } = useAuth();
  const userId = currentUser?.id || null;
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (userId) load(userId);
  }, [userId]);

  const mine = Boolean(userId) && snap.userId === userId;
  const loaded = mine && snap.loaded;
  const saved = mine ? snap.saved : null;
  // Nothing is shown or acted on until the person's own list is known, so a removed key never flashes up
  const shortcuts = useMemo(() => (loaded ? effectiveShortcuts(saved) : []), [loaded, saved]);

  const hint = useCallback((href: string) => hintForHref(shortcuts, href), [shortcuts]);

  return { shortcuts, saved, loaded, hint };
}
