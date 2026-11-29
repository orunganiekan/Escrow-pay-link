import crypto from "node:crypto";
import { connection, NextResponse } from "next/server";
import { sendOpsAlert } from "@/server/alerts";
import { log } from "@/server/log";
import { checkPlatformBalances, XLM_PER_ACCOUNT } from "@/server/stellar/balances";
import { STELLAR_NETWORK } from "@/server/stellar/config";

export const maxDuration = 30;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return process.env.NODE_ENV !== "production";
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/**
 * Low-XLM balance monitor for TREASURY, ISSUER, ESCROW and channel accounts.
 * Triggered by Vercel Cron (vercel.json) with `Authorization: Bearer $CRON_SECRET`;
 * any external scheduler / uptime monitor can call it with the same header.
 * Returns 503 when any account is below its threshold so monitors can alert too.
 */
export async function GET(request: Request) {
  await connection();
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let reports;
  try {
    reports = await checkPlatformBalances();
  } catch (err) {
    log.error("stellar.balance_check.failed", {}, err);
    return NextResponse.json({ ok: false, error: "Balance check failed." }, { status: 502 });
  }

  const low = reports.filter((r) => !r.ok);
  if (low.length > 0) {
    const lines = low.map((r) =>
      r.missing
        ? `• ${r.label} ${r.publicKey}: account not found on ${STELLAR_NETWORK}`
        : `• ${r.label} ${r.publicKey}: ${r.spendableXlm.toFixed(2)} XLM spendable (alert below ${r.thresholdXlm})` +
          (r.label === "TREASURY"
            ? ` — about ${Math.floor(r.spendableXlm / XLM_PER_ACCOUNT)} more checkouts/signups`
            : "")
    );
    await sendOpsAlert({
      event: "stellar.low_balance",
      subject: `Low XLM on ${low.map((r) => r.label).join(", ")} (${STELLAR_NETWORK})`,
      text: [
        `These ${STELLAR_NETWORK} platform accounts need XLM top-ups:`,
        ...lines,
        "",
        "TREASURY activates every buyer/vendor account; when it runs dry, checkouts and onboarding fail.",
        "ESCROW / ISSUER / channels pay transaction fees for releases, refunds and payments.",
      ].join("\n"),
      dedupeKey: `low-balance/${new Date().toISOString().slice(0, 13)}/${low.map((r) => r.label).join("+")}`,
      context: { network: STELLAR_NETWORK, low: low.map((r) => `${r.label}:${r.spendableXlm}`) },
    });
  }

  return NextResponse.json(
    { ok: low.length === 0, network: STELLAR_NETWORK, accounts: reports },
    { status: low.length === 0 ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
