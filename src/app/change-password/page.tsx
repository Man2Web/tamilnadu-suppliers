"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, Eye, EyeOff, CheckCircle2, AlertCircle, Loader2, ArrowRight, ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthContext";

export default function ChangePasswordPage() {
  const router = useRouter();
  const { currentUser, setCurrentUser } = useAuth();
  // First sign-in with a temporary password (the server blocks every other page until it is changed),
  // or a normal change from My Account. While the password must change, /api/auth/me is blocked, so no user is loaded.
  const forced = currentUser ? !!currentUser.mustChangePassword : true;
  const [done, setDone] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return; // Prevent duplicate requests
    setErrorMessage(null);
    setDone(false);

    if (!currentPassword) {
      setErrorMessage("Please type your current password.");
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setErrorMessage("New password must be at least 6 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("New password and confirmation do not match.");
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMessage("New password must be different from the current password.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(data.error || "Could not save the password. Please try again.");
        setLoading(false);
        return;
      }

      // The response carries status + permissions (same as login), so the menu shows at once
      if (data.user) {
        setCurrentUser(data.user);
      }
      if (forced) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setDone(true);
      setLoading(false);
    } catch (err) {
      console.error("Password update error:", err);
      setErrorMessage("Could not reach the server. Please check the internet and try again.");
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      {/* Brand Header */}
      <div className="text-center mb-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo.png" alt="" width={94} height={100} className="mx-auto h-[100px] w-auto mb-4" />
        <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight">
          {forced ? "Set your password" : "Change password"}
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1.5 font-medium">
          {forced ? "Choose your own password before you start." : "Type the password you use now, then the new one."}
        </p>
      </div>

      {/* Card */}
      <div className="bg-white rounded-2xl shadow-xl shadow-slate-200/60 border border-slate-200/80 p-6 sm:p-8 backdrop-blur-xs">
        {forced && (
          <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
            <div className="font-semibold flex items-center gap-1.5 mb-1">
              <Lock className="w-4 h-4 text-amber-600" />
              <span>You signed in with a temporary password</span>
            </div>
            <p className="text-amber-800 leading-relaxed">
              Choose a new password that only you know. After saving, you can use the app.
            </p>
          </div>
        )}

        {done && (
          <div
            role="status"
            className="mb-5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="font-semibold leading-relaxed">Your password is changed. Use the new password next time you sign in.</div>
          </div>
        )}

        {/* Error Alert */}
        {errorMessage && (
          <div
            id="change-password-error-alert"
            role="alert"
            className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5 animate-in fade-in slide-in-from-top-1 duration-200"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="font-semibold leading-relaxed">{errorMessage}</div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Current Temporary Password */}
          <div>
            <label
              htmlFor="current-password-input"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {forced ? "Temporary password" : "Password you use now"}
            </label>
            <div className="relative rounded-xl shadow-2xs">
              <input
                id="current-password-input"
                name="currentPassword"
                type={showCurrent ? "text" : "password"}
                required
                disabled={loading}
                placeholder={forced ? "The password you signed in with" : "The password you use now"}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full pl-3.5 pr-11 py-2.5 bg-slate-50 border border-slate-300 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 rounded-xl text-xs sm:text-sm text-slate-900 font-mono transition outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={showCurrent ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-600"
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* New Password */}
          <div>
            <label
              htmlFor="new-password-input"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              New password (at least 6 letters or numbers)
            </label>
            <div className="relative rounded-xl shadow-2xs">
              <input
                id="new-password-input"
                name="newPassword"
                type={showNew ? "text" : "password"}
                required
                disabled={loading}
                placeholder="Type your new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full pl-3.5 pr-11 py-2.5 bg-slate-50 border border-slate-300 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 rounded-xl text-xs sm:text-sm text-slate-900 font-mono transition outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={showNew ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-600"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* New password again */}
          <div>
            <label
              htmlFor="confirm-password-input"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              New password again
            </label>
            <div className="relative rounded-xl shadow-2xs">
              <input
                id="confirm-password-input"
                name="confirmPassword"
                type={showConfirm ? "text" : "password"}
                required
                disabled={loading}
                placeholder="Type the new password again"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full pl-3.5 pr-11 py-2.5 bg-slate-50 border border-slate-300 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 rounded-xl text-xs sm:text-sm text-slate-900 font-mono transition outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-500 hover:text-slate-600"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              id="change-password-submit-button"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium transition-colors disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span>{forced ? "Save and start" : "Save new password"}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </form>

        {!forced && (
          <div className="mt-4 text-center">
            <Link
              href="/my-account"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to My account</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
