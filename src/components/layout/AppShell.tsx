"use client";

import { NoticeHost } from "@/components/ui/Notice";
import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { SectionTabs, SideMenu, TabBar, TopBar } from "./AppMenu";
import { isComposing } from "./composing";
import { useNotifications } from "./NotificationsBell";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useAuth } from "@/lib/auth/AuthContext";
import { keepTabInPopups } from "@/lib/utils/formKeys";
import { startPageKeys } from "@/lib/utils/pageKeys";
import KeysHelp from "./KeysHelp";

/**
 * The frame around every screen. The page itself scrolls (not a box inside it), so phones hide their address bar
 * and nothing is left shifted after the keyboard closes. --menu-width / --top-bar / --tab-bar: bars that belong to a
 * page (new bill, stock count) start after the menu and sit clear of the phone's bars.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const { loading, offline, isSuperAdmin, currentUser } = useAuth();
  useGlobalShortcuts();
  useEffect(() => keepTabInPopups(), []);
  const isAuthPage = pathname === "/login" || pathname === "/change-password";
  const [keysOpen, setKeysOpen] = useState(false);
  useEffect(() => (isAuthPage ? undefined : startPageKeys({ showKeys: () => setKeysOpen(true) })), [isAuthPage]);
  const notifications = useNotifications(isSuperAdmin && !isAuthPage);

  // Full-screen standalone layout for login and first-time password setup
  if (isAuthPage) {
    return <main className="min-h-dvh w-full flex items-center justify-center p-4">{children}</main>;
  }

  const showMenu = !loading && Boolean(currentUser);
  const composing = isComposing(pathname);
  return (
    <div className={`app-frame min-h-dvh lg:flex lg:[--menu-width:16rem] print:block ${composing ? "composing" : ""}`}>
      {showMenu ? <SideMenu onKeys={() => setKeysOpen(true)} /> : <div className="hidden lg:block w-64 shrink-0 bg-[var(--menu)] print:hidden" />}
      <div className="flex-1 min-w-0">
        {showMenu ? <TopBar notifications={notifications} /> : <div className="h-[var(--top-bar)] print:hidden" />}
        {showMenu && <SectionTabs />}
        <main className="min-w-0 px-4 pt-4 pb-[calc(var(--tab-bar)+1.5rem)] md:px-6 lg:pt-5 lg:pb-10 print:p-0">{children}</main>
      </div>
      {showMenu && <TabBar />}
      <NoticeHost />
      {keysOpen && <KeysHelp onClose={() => setKeysOpen(false)} />}
      {offline && (
        <div role="status" className="fixed top-2 inset-x-2 z-[1300] mx-auto w-fit max-w-md rounded-xl bg-slate-900 px-4 py-2.5 text-center text-base text-white shadow-lg pointer-events-none print:hidden">
          No internet. What you typed is still here. Save when the internet is back.
        </div>
      )}
    </div>
  );
}
