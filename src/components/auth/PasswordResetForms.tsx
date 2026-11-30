"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";
import {
  AuthCardShell,
  AuthError,
  AuthNotice,
  authInputClass,
  authLabelClass,
  authPrimaryButtonClass,
  errorMessage,
} from "@/components/auth/AuthCard";

const MIN_PASSWORD_LENGTH = 8;

const backToSignIn = (
  <>
    Remembered it?{" "}
    <Link href="/login" className="text-[#1A1A1A] font-medium underline underline-offset-4">
      Back to sign in
    </Link>
  </>
);

export function ForgotPasswordForm({ initialEmail = "" }: { initialEmail?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const trimmed = email.trim();
    try {
      // Neon Auth emails a link to its own /reset-password/:token endpoint, which
      // validates the token and then redirects to this absolute URL with ?token=…
      // The origin must be listed under Neon Auth → Trusted domains.
      const res = await authClient.requestPasswordReset({
        email: trimmed,
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (res.error) {
        setError(res.error.message || "Could not send a reset link. Please try again.");
        return;
      }
      // Same confirmation whether or not the account exists — no account enumeration.
      setSentTo(trimmed);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      eyebrow="PASSWORD RESET"
      title={sentTo ? "Check your inbox" : "Forgot your password?"}
      subtitle={
        sentTo
          ? "If a seller account exists for that email, a reset link is on its way."
          : "Enter the email you sell with and we'll send you a link to choose a new password."
      }
      footer={backToSignIn}
    >
      {sentTo ? (
        <div className="space-y-4">
          <AuthNotice>
            We sent a reset link to <strong className="font-medium">{sentTo}</strong>. It
            expires in an hour. Check your spam folder if it doesn&apos;t arrive in a few
            minutes.
          </AuthNotice>
          <button
            type="button"
            onClick={() => setSentTo(null)}
            className="w-full h-12 rounded-full border border-[#E5E5E5] bg-[#FFFFFF] text-[#1A1A1A] text-[14px] font-medium hover:border-[#1A1A1A] transition-colors cursor-pointer"
          >
            Use a different email
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className={authLabelClass}>
              Email address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@store.com"
              className={authInputClass}
            />
          </div>
          <AuthError message={error} />
          <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
            {loading ? "Sending link..." : "Send reset link →"}
          </button>
        </form>
      )}
    </AuthCardShell>
  );
}

export function ResetPasswordForm({
  token,
  linkError,
}: {
  token: string | null;
  linkError: string | null;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!token || linkError) {
    return (
      <AuthCardShell
        eyebrow="PASSWORD RESET"
        title="This link has expired"
        subtitle="Reset links work once and expire after an hour. Request a fresh one to continue."
        footer={backToSignIn}
      >
        <Link
          href="/forgot-password"
          className={`${authPrimaryButtonClass} inline-flex items-center justify-center`}
        >
          Request a new link →
        </Link>
      </AuthCardShell>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setLoading(true);
    try {
      const res = await authClient.resetPassword({ newPassword: password, token: token! });
      if (res.error) {
        setError(
          res.error.message ||
            "This reset link is no longer valid. Request a new one and try again."
        );
        setLoading(false);
        return;
      }
      router.push("/login?reset=1");
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      eyebrow="PASSWORD RESET"
      title="Choose a new password"
      subtitle="Use at least 8 characters. You'll sign in with it next time."
      footer={backToSignIn}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="new-password" className={authLabelClass}>
            New password
          </label>
          <input
            id="new-password"
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className={authInputClass}
          />
        </div>
        <div>
          <label htmlFor="confirm-password" className={authLabelClass}>
            Confirm new password
          </label>
          <input
            id="confirm-password"
            type="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Re-enter your new password"
            className={authInputClass}
          />
        </div>
        <AuthError message={error} />
        <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
          {loading ? "Saving..." : "Save new password →"}
        </button>
      </form>
    </AuthCardShell>
  );
}
