"use client";

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/AuthContext";
import { BROWSER_KEYS } from "@/lib/shortcuts";
import { shortcutTargets } from "./menuLinks";
import { useMyShortcuts } from "./useMyShortcuts";

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.('[contenteditable="true"],[role="combobox"],[role="textbox"],[role="searchbox"]'));
}

function isDialogOpen(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"],[aria-modal="true"]') ||
      Array.from(document.querySelectorAll<HTMLElement>(".fixed.inset-0")).some(
        (el) => el.getAttribute("aria-label") !== "Close sidebar backdrop" && el.offsetParent !== null
      )
  );
}

/** The letter pressed, also when the keyboard is set to another language (then the key's place is used). */
function pressedLetter(e: KeyboardEvent): string {
  const k = (e.key || "").toLowerCase();
  if (/^[a-z]$/.test(k)) return k;
  return /^Key([A-Z])$/.exec(e.code || "")?.[1].toLowerCase() || "";
}

/**
 * Ctrl/Cmd + letter opens the page this person set in Settings -> Shortcuts (the standard ones are
 * Ctrl+Q New quotation, Ctrl+B New bill and Ctrl+C Customers; Ctrl+C still copies selected text). Mounted once (in AppShell). Does nothing while typing,
 * while a dialog is open, or when the page is not in this person's menu (no permission).
 */
export function useGlobalShortcuts() {
  const router = useRouter();
  const { hasPermission, isAdmin, isSuperAdmin } = useAuth();
  const { shortcuts } = useMyShortcuts();

  // Letter -> page, only for pages this person can open from their own menu
  const keyMap = useMemo(() => {
    const allowed = new Set(shortcutTargets({ isAdmin, isSuperAdmin, hasPermission: (p) => hasPermission(p) }).map((t) => t.href));
    const map = new Map<string, string>();
    for (const s of shortcuts) if (allowed.has(s.href) && !BROWSER_KEYS[s.key] && !map.has(s.key)) map.set(s.key, s.href);
    return map;
  }, [shortcuts, hasPermission, isAdmin, isSuperAdmin]);
  const keyMapRef = useRef(keyMap);
  useEffect(() => {
    keyMapRef.current = keyMap;
  }, [keyMap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.altKey || e.shiftKey) return;
      if (!(e.ctrlKey || e.metaKey) || (e.ctrlKey && e.metaKey)) return;
      const letter = pressedLetter(e);
      const href = keyMapRef.current.get(letter);
      if (!href) return;
      if (letter === "c" && String(window.getSelection?.() || "").length > 0) return; // keep normal copy
      // In a search box nothing is lost by going to another page
      if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.type === "search") && (isTypingTarget(e.target) || isTypingTarget(document.activeElement))) return;
      if (isDialogOpen()) return;
      e.preventDefault();
      router.push(href);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);
}
