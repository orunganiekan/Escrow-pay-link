import { redirect } from "next/navigation";
import { EmailPasswordAuthForm } from "@/components/auth/AuthCard";
import { auth } from "@/lib/auth/server";

export const instant = false;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reset?: string }>;
}) {
  const [{ data: session }, { reset }] = await Promise.all([auth.getSession(), searchParams]);
  if (session?.user) {
    redirect("/dashboard");
  }

  return (
    <EmailPasswordAuthForm
      mode="login"
      notice={reset === "1" ? "Password updated. Sign in with your new password." : undefined}
    />
  );
}
