/**
 * Delivery check for app email (Gmail SMTP with a Google App Password).
 *
 *   npx tsx scripts/test-email.ts you@example.com
 *
 * Sends a sample buyer OTP email through the same path production uses.
 */
import { config as loadEnv } from "dotenv";
import { sendBuyerOtpEmail } from "../src/server/email";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

async function main() {
  const to = process.argv[2];
  if (!to || !to.includes("@")) {
    console.error("Usage: npx tsx scripts/test-email.ts <recipient-email>");
    process.exit(1);
  }

  if (!process.env.GMAIL_SMTP_USER || !process.env.GMAIL_SMTP_APP_PASSWORD) {
    console.error("Gmail SMTP is not configured (GMAIL_SMTP_USER + GMAIL_SMTP_APP_PASSWORD).");
    process.exit(1);
  }
  console.log(`[email] provider: Gmail SMTP as ${process.env.GMAIL_SMTP_USER}`);

  const result = await sendBuyerOtpEmail({
    to,
    orderCode: "ORDER #EPL-TEST",
    productName: "Email delivery test",
    otp: "123456",
  });

  if (!result.ok) {
    console.error(`[email] FAILED: ${result.error}`);
    process.exit(1);
  }
  console.log(`[email] sent via ${result.mode} to ${to}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
