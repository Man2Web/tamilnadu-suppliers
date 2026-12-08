"use client";

import React, { useCallback, useState } from "react";
import { usePathname } from "next/navigation";
import Navbar from "./Navbar";
import TopMenu from "./TopMenu";
import { useGlobalShortcuts } from "./useGlobalShortcuts";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  useGlobalShortcuts();
  // Mobile menu drawer (< lg). On laptops/desktops the top menu bar is always visible.
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const toggleMobileMenu = useCallback(() => setIsMobileMenuOpen((prev) => !prev), []);
  const closeMobileMenu = useCallback(() => setIsMobileMenuOpen(false), []);

  // Full-screen standalone layout for login and first-time password setup
  const isAuthPage = pathname === "/login" || pathname === "/change-password";

  if (isAuthPage) {
    return (
      <main className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4">
        {children}
      </main>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#f6f7f9] text-slate-900">
      <Navbar onToggleSidebar={toggleMobileMenu} isSidebarOpen={isMobileMenuOpen} />
      <TopMenu mobileOpen={isMobileMenuOpen} onCloseMobile={closeMobileMenu} />
      <main className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-6 min-w-0">{children}</main>
    </div>
  );
}
