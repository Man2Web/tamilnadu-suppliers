"use client";

import { NoticeHost } from "@/components/ui/Notice";
import React from "react";
import { usePathname } from "next/navigation";
import { SideMenu, TabBar, TopBar, isComposing } from "./AppMenu";
import { useNotifications } from "./NotificationsBell";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useAuth } from "@/lib/auth/AuthContext";

/**
 * The frame around every screen. The page itself scrolls (not a box inside it), so phones hide their address bar
 * and nothing is left shifted after the keyboard closes. --menu-width / --top-bar / --tab-bar: bars that belong to a
 * page (new bill, stock count) start after the menu and sit clear of the phone's bars.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const { loading, offline, isSuperAdmin, currentUser } = useAuth();
  useGlobalShortcuts();
  const isAuthPage = pathname === "/login" || pathname === "/change-password";
  const notifications = useNotifications(isSuperAdmin && !isAuthPage);

  // Full-screen standalone layout for login and first-time password setup
  if (isAuthPage) {
    return <main className="min-h-dvh w-full flex items-center justify-center p-4">{children}</main>;
  }

  const showMenu = !loading && Boolean(currentUser);
  const composing = isComposing(pathname);
  return (
    <div className={`app-frame min-h-dvh lg:flex lg:[--menu-width:15rem] print:block ${composing ? "composing" : ""}`}>
      {showMenu ? <SideMenu notifications={notifications} /> : <div className="hidden lg:block w-60 shrink-0 bg-[#f7f7f9] border-r border-[var(--hairline)] print:hidden" />}
      <div className="flex-1 min-w-0">
        {showMenu ? <TopBar notifications={notifications} /> : <div className="lg:hidden h-[var(--top-bar)] print:hidden" />}
        <main className="min-w-0 px-4 pt-4 pb-[calc(var(--tab-bar)+1.5rem)] md:px-6 lg:px-8 lg:pt-7 lg:pb-10 print:p-0">{children}</main>
      </div>
      {showMenu && <TabBar />}
      <NoticeHost />
      {offline && (
        <div role="status" className="fixed top-2 inset-x-2 z-[1300] mx-auto w-fit max-w-md rounded-xl bg-slate-900 px-4 py-2.5 text-center text-base text-white shadow-lg pointer-events-none print:hidden">
          No internet. What you typed is still here. Save when the internet is back.
        </div>
      )}
    </div>
  );
}
