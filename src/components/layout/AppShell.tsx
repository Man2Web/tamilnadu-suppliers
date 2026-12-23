"use client";

import React, { useCallback, useState } from "react";
import { usePathname } from "next/navigation";
import Navbar from "./Navbar";
import TopMenu from "./TopMenu";
import Sidebar from "./Sidebar";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useAuth } from "@/lib/auth/AuthContext";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isAdmin, loading } = useAuth();
  useGlobalShortcuts();
  // Phone/tablet menu drawer (< lg). On laptops and desktops the menu is always visible.
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const toggleMobileMenu = useCallback(() => setIsMobileMenuOpen((prev) => !prev), []);
  const closeMobileMenu = useCallback(() => setIsMobileMenuOpen(false), []);

  // Full-screen standalone layout for login and first-time password setup
  const isAuthPage = pathname === "/login" || pathname === "/change-password";

  if (isAuthPage) {
    return (
      <main className="min-h-dvh w-full bg-slate-50 flex items-center justify-center p-4">
        {children}
      </main>
    );
  }

  const mainClass = "flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-6 min-w-0 print:overflow-visible print:p-0";

  // Owner and accountant: Zoho Books style left sidebar.
  // --menu-width: bars fixed to the bottom of a page (Make bill, New quotation) start after the menu.
  if (!loading && isAdmin) {
    return (
      <div className="relative flex flex-col h-dvh w-full overflow-hidden bg-[#f6f7f9] text-slate-900 lg:[--menu-width:15rem] print:block print:h-auto print:w-auto print:overflow-visible print:bg-white">
        <Navbar onToggleSidebar={toggleMobileMenu} isSidebarOpen={isMobileMenuOpen} />
        <div className="flex flex-1 min-h-0 print:block">
          <Sidebar mobileOpen={isMobileMenuOpen} onCloseMobile={closeMobileMenu} />
          <main className={mainClass}>{children}</main>
        </div>
      </div>
    );
  }

  // Billing staff: the simple top menu they already know.
  return (
    <div className="relative flex flex-col h-dvh w-full overflow-hidden bg-[#f6f7f9] text-slate-900">
      <Navbar onToggleSidebar={toggleMobileMenu} isSidebarOpen={isMobileMenuOpen} />
      {!loading && <TopMenu mobileOpen={isMobileMenuOpen} onCloseMobile={closeMobileMenu} />}
      <main className={mainClass}>{children}</main>
    </div>
  );
}
