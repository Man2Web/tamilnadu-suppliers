"use client";

import { say } from "@/components/ui/Notice";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, CheckCheck, Loader2, LogIn, LogOut, RefreshCw } from "lucide-react";
import type { ActivityNotification } from "@/lib/types";

// Who signed in and out (owner only). Loaded once in AppShell and shown by the side menu and the phone top bar.

export function useNotifications(isSuperAdmin: boolean) {
  const [notifications, setNotifications] = useState<ActivityNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [rejectingSessionId, setRejectingSessionId] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const res = await fetch("/api/admin/notifications?limit=25", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
          setUnreadCount(data.unreadCount || 0);
        }
      }
    } catch (err) {
      console.error("Failed to fetch notifications:", err);
    }
  }, [isSuperAdmin]);

  // Initial fetch and 10s polling for live notifications
  useEffect(() => {
    if (isSuperAdmin) {
      fetchNotifications();
      const interval = setInterval(() => {
        if (document.visibilityState === "visible") {
          fetchNotifications();
        }
      }, 10000);
      return () => clearInterval(interval);
    }
  }, [isSuperAdmin, fetchNotifications]);

  const markAllAsRead = async () => {
    try {
      const res = await fetch("/api/admin/notifications", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setUnreadCount(0);
        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      }
    } catch (err) {
      console.error("Failed to mark notifications read:", err);
    }
  };

  const handleRejectSessionFromNotif = async (sessionId: string, empName: string) => {
    if (rejectingSessionId) return;
    const confirmPrompt = window.confirm(
      `Terminate session for ${empName}?\n\nThis will immediately disconnect the user and redirect them to the login screen.`
    );
    if (!confirmPrompt) return;

    setRejectingSessionId(sessionId);
    try {
      const res = await fetch(`/api/admin/sessions/${sessionId}/reject`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.sessionId === sessionId ? { ...n, isRejected: true } : n))
        );
      } else {
        const errData = await res.json().catch(() => ({}));
        say(errData.error || "Could not sign that person out.", "problem");
      }
    } catch (err) {
      console.error("Failed to reject session:", err);
      say("Could not sign that person out. Check the internet and try again.", "problem");
    } finally {
      setRejectingSessionId(null);
    }
  };

  return { enabled: isSuperAdmin, notifications, unreadCount, rejectingSessionId, fetchNotifications, markAllAsRead, handleRejectSessionFromNotif };
}

export type Notifications = ReturnType<typeof useNotifications>;

export function NotificationsBell({ notifications: data, align }: { notifications: Notifications; align: "left" | "right" }) {
  const { enabled, notifications, unreadCount, rejectingSessionId, fetchNotifications, markAllAsRead, handleRejectSessionFromNotif } = data;
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isNotificationsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setIsNotificationsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [isNotificationsOpen]);

  if (!enabled) return null;
  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => {
          setIsNotificationsOpen((prev) => !prev);
          if (!isNotificationsOpen && unreadCount > 0) markAllAsRead();
        }}
        aria-label="Sign-in activity"
        aria-expanded={isNotificationsOpen}
        className="relative w-11 h-11 lg:w-9 lg:h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-black/5"
      >
        <Bell className="w-[22px] h-[22px] lg:w-[18px] lg:h-[18px]" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span className="absolute top-0.5 right-0.5 lg:-top-0.5 lg:-right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--brand)] text-white font-semibold text-2xs flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {isNotificationsOpen && (
        <div
          className={`max-sm:fixed max-sm:inset-x-3 max-sm:top-[calc(var(--top-bar)+0.25rem)] sm:absolute sm:w-96 mt-1 bg-white rounded-xl shadow-[var(--shadow-float)] overflow-hidden z-50 ${align === "left" ? "sm:left-0" : "sm:right-0"}`}
        >
          {/* Popover Header */}
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-xs text-slate-900">
                Login & Logout Activity
              </span>
              {unreadCount > 0 && (
                <span className="pill pill-red">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={fetchNotifications}
                title="Refresh activity"
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              {unreadCount > 0 && (
                <button
                  onClick={markAllAsRead}
                  title="Mark all as read"
                  className="p-1 rounded-lg hover:bg-slate-200 text-blue-600 font-semibold text-xs flex items-center gap-1 transition"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark Read
                </button>
              )}
            </div>
          </div>

          {/* Notifications List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                No sign-in or sign-out activity recorded yet.
              </div>
            ) : (
              notifications.map((notif) => {
                const isSignIn = notif.type === "SIGN_IN";
                return (
                  <div
                    key={notif.id}
                    className={`p-3 text-xs transition ${
                      notif.isRead ? "bg-white hover:bg-slate-50/70" : "bg-blue-50/30 hover:bg-blue-50/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            isSignIn
                              ? "bg-emerald-50 text-emerald-600 border border-emerald-200"
                              : "bg-slate-100 text-slate-600 border border-slate-200"
                          }`}
                        >
                          {isSignIn ? <LogIn className="w-3.5 h-3.5" /> : <LogOut className="w-3.5 h-3.5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 truncate">
                              {notif.userName}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-2xs font-semibold ${
                                notif.role === "ADMIN"
                                  ? "bg-blue-100 text-blue-700"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              {notif.role === "SUPER_ADMIN" ? "Owner" : notif.role === "ADMIN" ? "Admin" : "Staff"}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            {notif.username}
                          </div>
                          <div className="text-2xs text-slate-500 mt-0.5 flex items-center gap-2">
                            <span>{new Date(notif.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                        </div>
                      </div>

                      {/* Rejection action (strictly rejection-only, NO APPROVE BUTTON) */}
                      {isSignIn && !notif.isRejected && (
                        <button
                          onClick={() => handleRejectSessionFromNotif(notif.sessionId, notif.userName)}
                          disabled={rejectingSessionId === notif.sessionId}
                          title="Terminate this login session"
                          className="shrink-0 text-2xs font-semibold px-2 py-1 rounded-md bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition disabled:opacity-50"
                        >
                          {rejectingSessionId === notif.sessionId ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            "Reject"
                          )}
                        </button>
                      )}
                      {notif.isRejected && (
                        <span className="pill pill-red shrink-0">
                          Terminated
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Popover Footer */}
          <div className="p-2.5 bg-slate-50 border-t border-slate-200 text-center">
            <Link
              href="/admin/sessions"
              onClick={() => setIsNotificationsOpen(false)}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              View All Login Activity & Sessions →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
