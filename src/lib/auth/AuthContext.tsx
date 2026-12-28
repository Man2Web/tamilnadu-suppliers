"use client";

import { say } from "@/components/ui/Notice";
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { User, UserRole } from "@/lib/types";
import { ModulePermissionId, checkUserPermission } from "@/lib/types/permissions";
import { installRequestKeys } from "@/lib/idempotency/client";
import { forgetOldCopies } from "@/lib/utils/typedCopies";

// Before anything on the page can save: a button pressed twice must not save twice.
installRequestKeys();

interface AuthContextType {
  currentUser: User | null;
  users: User[];
  loading: boolean;
  /** The last check did not reach the server. The person stays signed in and nothing typed is lost. */
  offline: boolean;
  setCurrentUser: (user: User | null) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshUsers: () => Promise<void>;
  hasPermission: (permission: ModulePermissionId | string) => boolean;
  hasAnyPermission: (permissions: (ModulePermissionId | string)[]) => boolean;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isBilling: boolean;
  fetchWithAuth: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [currentUser, setCurrentUserState] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const failuresRef = useRef(0);
  const refreshRef = useRef<(() => void) | null>(null);

  const isLoggingOutRef = useRef(false);
  const isFetchingSessionRef = useRef(false);

  // Directly set authenticated user state (e.g. after fast client-side login)
  const setCurrentUser = useCallback((user: User | null) => {
    setCurrentUserState(user);
    setLoading(false);
  }, []);

  // Load current authenticated user session from server-side HttpOnly cookie
  const refreshUser = useCallback(async () => {
    if (isFetchingSessionRef.current) return;
    isFetchingSessionRef.current = true;
    try {
      const res = await fetch("/api/auth/me", {
        headers: { "Cache-Control": "no-cache" },
        credentials: "include",
      });
      // The server had a problem: it did not say "signed out". Keep the person on the page they are typing in.
      if (res.status !== 401 && !res.ok) throw new Error(`The sign-in check answered ${res.status}`);
      const data = await res.json().catch(() => ({}));
      failuresRef.current = 0;
      setOffline(false);
      if (res.ok && data.authenticated && data.user) {
        setCurrentUserState(data.user);
      } else {
        setCurrentUserState(null);
        const here = window.location.pathname;
        if (data.isSessionRejected || data.code === "SESSION_REJECTED") {
          router.replace("/login?error=session_rejected");
        } else if (here !== "/login" && here !== "/change-password") {
          router.replace("/login?error=signed_out");
        }
      }
      setLoading(false);
    } catch {
      // Weak internet: whoever was signed in stays signed in. One missed check is nothing; after two, say so.
      failuresRef.current += 1;
      if (failuresRef.current >= 2 || !navigator.onLine) setOffline(true);
      window.setTimeout(() => refreshRef.current?.(), 3000);
    } finally {
      isFetchingSessionRef.current = false;
    }
  }, [router]);

  // The newest refreshUser, for the second try after a weak signal
  useEffect(() => {
    refreshRef.current = refreshUser;
    return () => {
      refreshRef.current = null;
    };
  }, [refreshUser]);

  // Fetch full user list on-demand (strictly on Account Management screen, not eagerly on all pages)
  const refreshUsers = useCallback(async () => {
    try {
      const res = await fetch("/api/users", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setUsers(data);
        }
      }
    } catch (err) {
      console.error("Failed to load user list:", err);
    }
  }, []);

  useEffect(() => {
    refreshUser();
    // Heartbeat check every 12 seconds to instantly detect session termination by Super Admin
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshUser();
      }
    }, 12000);
    // The phone found its signal again: check at once
    window.addEventListener("online", refreshUser);
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", refreshUser);
    };
  }, [refreshUser]);

  // Reliable server-invalidated logout with full history entry replacement
  const logout = useCallback(async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;

    try {
      const res = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Logout request failed on server.");
      }

      // Purge local state
      forgetOldCopies(true);
      setCurrentUserState(null);
      setUsers([]);

      // Perform a full browser window replacement to /login?logged_out=1:
      // 1. Replaces browser history so Back button cannot return to dashboard
      // 2. Completely clears all client-side React memory, caches, and timers
      if (typeof window !== "undefined") {
        window.location.replace("/login?logged_out=1");
      } else {
        router.replace("/login?logged_out=1");
      }
    } catch (err: unknown) {
      console.error("Logout request failed:", err);
      const msg = err instanceof Error ? err.message : "Could not sign out. Check the internet and try again.";
      if (typeof window !== "undefined") {
        say(msg, "problem");
      }
    } finally {
      isLoggingOutRef.current = false;
    }
  }, [router]);

  const hasPermission = useCallback(
    (permission: ModulePermissionId | string): boolean => {
      if (!currentUser || currentUser.status !== "ACTIVE") return false;
      if (currentUser.role === "SUPER_ADMIN") return true;
      return checkUserPermission(currentUser, permission);
    },
    [currentUser]
  );

  const hasAnyPermission = useCallback(
    (permissions: (ModulePermissionId | string)[]): boolean => {
      if (!currentUser || currentUser.status !== "ACTIVE") return false;
      if (currentUser.role === "SUPER_ADMIN") return true;
      return permissions.some((p) => hasPermission(p));
    },
    [currentUser, hasPermission]
  );

  const isSuperAdmin = currentUser?.role === "SUPER_ADMIN" && currentUser?.status === "ACTIVE";
  const isAdmin =
    (currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN") &&
    currentUser?.status === "ACTIVE";
  const isBilling = currentUser?.role === "BILLING" && currentUser?.status === "ACTIVE";

  const fetchWithAuth = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const res = await fetch(input, {
        ...init,
        credentials: "include",
      });

      if (res.status === 401) {
        try {
          const clone = res.clone();
          const data = await clone.json();
          if (data?.isSessionRejected || data?.code === "SESSION_REJECTED") {
            setCurrentUserState(null);
            router.replace("/login?error=session_rejected");
          }
        } catch {
          // ignore non-json
        }
      }

      return res;
    },
    [router]
  );

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        users,
        loading,
        offline,
        setCurrentUser,
        logout,
        refreshUser,
        refreshUsers,
        hasPermission,
        hasAnyPermission,
        isSuperAdmin,
        isAdmin,
        isBilling,
        fetchWithAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export function PermissionGate({
  permission,
  children,
  fallback = null,
}: {
  permission: ModulePermissionId | string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const { hasPermission } = useAuth();
  if (!hasPermission(permission)) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
