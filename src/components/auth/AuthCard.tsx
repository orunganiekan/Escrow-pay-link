"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { authClient } from "@/lib/auth/client";

interface AuthShellProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthCardShell({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
}: AuthShellProps) {
  return (
    <main className="min-h-screen bg-[#F8F6F1] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[420px] mb-6 flex items-center">
        <Link
          href="/"
          className="text-[16px] font-semibold tracking-tight text-[#1A1A1A]"
        >
          EscrowPay
        </Link>
      </div>

      <section className="w-full max-w-[420px] bg-[#FFFFFF] border border-[#E5E5E5] rounded-2xl p-8">
        <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#5F6368]">
          {eyebrow}
        </p>
        <h1 className="mt-2 text-[24px] font-semibold tracking-[-0.02em] text-[#1A1A1A] leading-tight">
          {title}
        </h1>
        <p className="mt-2 text-[14px] text-[#5F6368] leading-relaxed">
          {subtitle}
        </p>

        <div className="mt-6">{children}</div>

        {footer ? (
          <div className="mt-6 pt-5 border-t border-[#E5E5E5] text-[13px] text-[#5F6368] text-center">
            {footer}
          </div>
        ) : null}
      </section>
    </main>
  );
}

export const authInputClass =
  "w-full h-11 px-3.5 rounded-xl bg-[#FFFFFF] border border-[#E5E5E5] text-[14px] text-[#1A1A1A] placeholder:text-[#5F6368]/60 focus:outline-none focus:border-[#1A1A1A] transition-colors";
export const authLabelClass = "block text-[13px] font-medium text-[#1A1A1A] mb-1.5";
export const authPrimaryButtonClass =
  "w-full h-12 rounded-full bg-[#1A1A1A] text-[#FFFFFF] text-[14px] font-medium hover:bg-[#1A1A1A]/90 disabled:opacity-60 transition-opacity cursor-pointer";

export function AuthError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-xl bg-[#FDECEC] border border-[#FECACA] px-3.5 py-2.5 text-[13px] text-[#B42318]"
    >
      {message}
    </div>
  );
}

export function AuthNotice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-xl bg-[#F8F6F1] border border-[#E5E5E5] px-3.5 py-2.5 text-[13px] text-[#1A1A1A] leading-relaxed"
    >
      {children}
    </div>
  );
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Please try again.";
}

interface EmailAuthFormProps {
  mode: "login" | "signup";
  notice?: string;
}

export function EmailPasswordAuthForm({ mode, notice }: EmailAuthFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isSignup = mode === "signup";
  const [method, setMethod] = useState<"password" | "code">("password");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const trimmedEmail = email.trim();
      const res = isSignup
        ? await authClient.signUp.email({
            email: trimmedEmail,
            password,
            name: trimmedEmail.split("@")[0] || "Seller",
          })
        : await authClient.signIn.email({
            email: trimmedEmail,
            password,
          });

      if (res.error) {
        setError(res.error.message || "Authentication failed. Please try again.");
        setLoading(false);
        return;
      }

      router.push(isSignup ? "/onboarding" : "/dashboard");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  }

  return (
    <AuthCardShell
      eyebrow={isSignup ? "SELLER ACCOUNT" : "SELLER SIGN IN"}
      title={isSignup ? "Create your seller account" : "Welcome back"}
      subtitle={
        isSignup
          ? "Start sharing protected Naira payment links on WhatsApp and Instagram."
          : "Sign in to manage your pay links, orders, and payouts."
      }
      footer={
        isSignup ? (
          <>
            Already have a store?{" "}
            <Link
              href="/login"
              className="text-[#1A1A1A] font-medium underline underline-offset-4"
            >
              Sign in
            </Link>
          </>
        ) : (
          <>
            New to EscrowPay?{" "}
            <Link
              href="/signup"
              className="text-[#1A1A1A] font-medium underline underline-offset-4"
            >
              Create a seller account
            </Link>
          </>
        )
      }
    >
      {notice ? (
        <div className="mb-5">
          <AuthNotice>{notice}</AuthNotice>
        </div>
      ) : null}

      {!isSignup ? (
        <SignInMethodToggle
          method={method}
          onChange={(next) => {
            setMethod(next);
            setError(null);
          }}
        />
      ) : null}

      {!isSignup && method === "code" ? (
        <EmailCodeSignInForm initialEmail={email} />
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
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@store.com"
            className={authInputClass}
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <label
              htmlFor="password"
              className="block text-[13px] font-medium text-[#1A1A1A]"
            >
              Password
            </label>
            {!isSignup ? (
              <Link
                href={email.trim() ? `/forgot-password?email=${encodeURIComponent(email.trim())}` : "/forgot-password"}
                className="text-[12px] text-[#5F6368] underline underline-offset-2 hover:text-[#1A1A1A]"
              >
                Forgot password?
              </Link>
            ) : null}
          </div>
          <input
            id="password"
            type="password"
            required
            minLength={8}
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className={authInputClass}
          />
        </div>

        <AuthError message={error} />

        <button
          type="submit"
          disabled={loading}
          className={authPrimaryButtonClass}
        >
          {loading
            ? isSignup
              ? "Creating account..."
              : "Signing in..."
            : isSignup
              ? "Continue →"
              : "Sign in →"}
        </button>
        {isSignup ? (
          <p className="text-center text-[12px] leading-snug text-[#5F6368]">
            By creating an account you agree to the{" "}
            <Link href="/legal/terms" className="underline underline-offset-2 hover:text-[#1A1A1A]">
              Terms
            </Link>
            ,{" "}
            <Link href="/legal/escrow" className="underline underline-offset-2 hover:text-[#1A1A1A]">
              Escrow Agreement
            </Link>{" "}
            and{" "}
            <Link href="/legal/privacy" className="underline underline-offset-2 hover:text-[#1A1A1A]">
              Privacy Policy
            </Link>
            .
          </p>
        ) : null}
      </form>
      )}
    </AuthCardShell>
  );
}

function SignInMethodToggle({
  method,
  onChange,
}: {
  method: "password" | "code";
  onChange: (method: "password" | "code") => void;
}) {
  const options = [
    { value: "password", label: "Password" },
    { value: "code", label: "Email me a code" },
  ] as const;
  return (
    <div
      role="tablist"
      aria-label="Sign-in method"
      className="mb-5 grid grid-cols-2 gap-1 rounded-full bg-[#F8F6F1] border border-[#E5E5E5] p-1"
    >
      {options.map((opt) => {
        const active = method === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`h-9 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
              active
                ? "bg-[#FFFFFF] text-[#1A1A1A] border border-[#E5E5E5]"
                : "text-[#5F6368] hover:text-[#1A1A1A]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const RESEND_COOLDOWN_SECONDS = 30;

/**
 * Passwordless sign-in for existing sellers via Neon Auth's Email OTP plugin.
 * Step 1 emails a 6-digit code; step 2 exchanges it for a session.
 */
function EmailCodeSignInForm({ initialEmail }: { initialEmail: string }) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendCode() {
    setError(null);
    setLoading(true);
    try {
      const res = await authClient.emailOtp.sendVerificationOtp({
        email: email.trim(),
        type: "sign-in",
      });
      if (res.error) {
        setError(res.error.message || "Could not send a code. Please try again.");
        return;
      }
      setStep("code");
      setOtp("");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authClient.signIn.emailOtp({
        email: email.trim(),
        otp: otp.trim(),
      });
      if (res.error) {
        setError(res.error.message || "That code didn't work. Check it and try again.");
        setLoading(false);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  }

  if (step === "email") {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendCode();
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="otp-email" className={authLabelClass}>
            Email address
          </label>
          <input
            id="otp-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@store.com"
            className={authInputClass}
          />
        </div>
        <AuthError message={error} />
        <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
          {loading ? "Sending code..." : "Send me a sign-in code →"}
        </button>
        <p className="text-center text-[12px] leading-snug text-[#5F6368]">
          We&apos;ll email a 6-digit code — no password needed.
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={verifyCode} className="space-y-4">
      <AuthNotice>
        We sent a 6-digit code to <strong className="font-medium">{email.trim()}</strong>.
        It expires in a few minutes.
      </AuthNotice>
      <div>
        <label htmlFor="otp-code" className={authLabelClass}>
          Sign-in code
        </label>
        <input
          id="otp-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="000000"
          className={`${authInputClass} font-mono tracking-[0.3em] text-center text-[18px]`}
        />
      </div>
      <AuthError message={error} />
      <button
        type="submit"
        disabled={loading || otp.length !== 6}
        className={authPrimaryButtonClass}
      >
        {loading ? "Signing in..." : "Sign in →"}
      </button>
      <div className="flex items-center justify-between text-[12px] text-[#5F6368]">
        <button
          type="button"
          onClick={() => {
            setStep("email");
            setError(null);
          }}
          className="underline underline-offset-2 hover:text-[#1A1A1A] cursor-pointer"
        >
          Use a different email
        </button>
        <button
          type="button"
          disabled={loading || cooldown > 0}
          onClick={() => void sendCode()}
          className="underline underline-offset-2 hover:text-[#1A1A1A] disabled:no-underline disabled:opacity-60 cursor-pointer disabled:cursor-default"
        >
          {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
        </button>
      </div>
    </form>
  );
}
