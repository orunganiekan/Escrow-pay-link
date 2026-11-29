import { sendOpsEmail } from "@/server/email";
import { log } from "@/server/log";

export interface OpsAlert {
  /** Stable machine name, e.g. "stellar.low_balance". */
  event: string;
  subject: string;
  text: string;
  /** De-duplicates the email for one alert run (Resend idempotency key). */
  dedupeKey: string;
  context?: Record<string, unknown>;
}

/**
 * Raises an operational alert on every configured channel:
 * - always a structured `level: "error"` log line (Vercel log alerts / drains),
 * - a POST to ALERT_WEBHOOK_URL (Slack / Discord / Google Chat compatible), if set,
 * - an email to ALERT_EMAIL (falls back to ADMIN_EMAIL), if an email provider is set.
 * Delivery failures are logged but never thrown.
 */
export async function sendOpsAlert(alert: OpsAlert): Promise<{ webhook: boolean; email: boolean }> {
  log.error(alert.event, { subject: alert.subject, ...alert.context });

  const webhookUrl = process.env.ALERT_WEBHOOK_URL?.trim();
  const emailTo = (process.env.ALERT_EMAIL || process.env.ADMIN_EMAIL)?.trim();
  const message = `*${alert.subject}*\n${alert.text}`;

  const [webhook, email] = await Promise.all([
    webhookUrl
      ? fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // `text` for Slack/Google Chat, `content` for Discord.
          body: JSON.stringify({ text: message, content: message.slice(0, 2000) }),
          signal: AbortSignal.timeout(5_000),
        })
          .then((r) => {
            if (!r.ok) log.warn("alert.webhook.failed", { status: r.status });
            return r.ok;
          })
          .catch((err) => {
            log.warn("alert.webhook.failed", {}, err);
            return false;
          })
      : Promise.resolve(false),
    emailTo
      ? sendOpsEmail({
          to: emailTo,
          subject: `[EscrowPay] ${alert.subject}`,
          text: alert.text,
          idempotencyKey: alert.dedupeKey,
        })
          .then((r) => r.ok)
          .catch((err) => {
            log.warn("alert.email.failed", {}, err);
            return false;
          })
      : Promise.resolve(false),
  ]);

  return { webhook, email };
}
