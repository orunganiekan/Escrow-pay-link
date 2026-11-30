import { ResetPasswordForm } from "@/components/auth/PasswordResetForms";

export const instant = false;

/**
 * Landing page for Neon Auth reset emails. The hosted auth server validates the
 * emailed link and redirects here with `?token=…` (or `?error=INVALID_TOKEN`).
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; error?: string | string[] }>;
}) {
  const { token, error } = await searchParams;
  return (
    <ResetPasswordForm
      token={typeof token === "string" && token ? token : null}
      linkError={typeof error === "string" ? error : null}
    />
  );
}
