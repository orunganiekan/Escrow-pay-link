import { Keypair, type Transaction, type TransactionBuilder } from "@stellar/stellar-sdk";
import { log } from "@/server/log";
import { withFirstAvailableLock } from "@/server/locks";
import { getHorizon, getPlatformKeypair, isHorizonNotFound, type PlatformRole } from "./config";

/** A transaction Horizon rejected with result codes (it was NOT applied). */
export class StellarTxFailedError extends Error {
  constructor(
    message: string,
    readonly resultCodes: { transaction?: string; operations?: string[] } | undefined,
    readonly hash: string
  ) {
    super(message);
    this.name = "StellarTxFailedError";
  }
  get isBadSequence(): boolean {
    return this.resultCodes?.transaction === "tx_bad_seq";
  }
}

/** Horizon never confirmed the tx and its time bounds have passed: it can no longer apply. */
export class StellarTxExpiredError extends Error {
  constructor(readonly hash: string) {
    super(`Stellar tx ${hash} was not confirmed before it expired.`);
    this.name = "StellarTxExpiredError";
  }
}

type HorizonErrorShape = {
  message?: string;
  response?: {
    status?: number;
    data?: { detail?: string; extras?: { result_codes?: { transaction?: string; operations?: string[] } } };
  };
};

function classify(err: unknown):
  | { kind: "failed"; codes: { transaction?: string; operations?: string[] }; detail: string }
  | { kind: "uncertain"; reason: string }
  | { kind: "rejected"; status: number; detail: string } {
  const e = err as HorizonErrorShape;
  const status = e.response?.status;
  const codes = e.response?.data?.extras?.result_codes;
  if (codes) {
    return { kind: "failed", codes, detail: e.response?.data?.detail || e.message || "" };
  }
  // No response (socket reset, DNS, client timeout), 504 Timeout or other 5xx:
  // the tx may still be in a ledger, so it must be confirmed before any retry.
  if (status === undefined || status === 504 || status >= 500) {
    return { kind: "uncertain", reason: status ? `HTTP ${status}` : e.message || "no response" };
  }
  return { kind: "rejected", status, detail: e.response?.data?.detail || e.message || "" };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ConfirmOptions {
  /** Delay between hash lookups while confirming an uncertain submission. */
  pollMs?: number;
  /** Extra wait after maxTime so the closing ledger is visible on Horizon. */
  graceMs?: number;
}

async function lookup(hash: string): Promise<"success" | "failed" | "missing"> {
  try {
    const record = await getHorizon().transactions().transaction(hash).call();
    return record.successful ? "success" : "failed";
  } catch (err) {
    if (isHorizonNotFound(err)) return "missing";
    throw err;
  }
}

/**
 * Submits a fully signed transaction and returns its hash once it is in a ledger.
 *
 * On a Horizon 504 / 5xx / dropped connection the outcome is unknown, so instead
 * of failing (and letting a caller retry into a double payment) it polls
 * `GET /transactions/{hash}` and re-submits the *same* signed envelope — which
 * is idempotent, as its sequence number can only be consumed once — until the
 * tx shows up or its time bounds expire.
 */
export async function submitAndConfirm(tx: Transaction, opts: ConfirmOptions = {}): Promise<string> {
  const pollMs = opts.pollMs ?? 2_000;
  const graceMs = opts.graceMs ?? 6_000;
  const hash = Buffer.from(tx.hash()).toString("hex");
  const maxTimeMs = Number(tx.timeBounds?.maxTime ?? 0) * 1000;
  if (!maxTimeMs) {
    throw new Error("Refusing to submit a Stellar tx without a maxTime: a 504 could never be resolved.");
  }

  const toFailed = (c: { codes: { transaction?: string; operations?: string[] }; detail: string }) =>
    new StellarTxFailedError(`Stellar tx failed (${JSON.stringify(c.codes)}): ${c.detail}`, c.codes, hash);

  try {
    const res = await getHorizon().submitTransaction(tx);
    return res.hash;
  } catch (err) {
    const c = classify(err);
    if (c.kind === "failed") throw toFailed(c);
    if (c.kind === "rejected") throw err;
    log.warn("stellar.submit.uncertain", { hash, reason: c.reason });
  }

  while (Date.now() < maxTimeMs + graceMs) {
    await sleep(pollMs);

    const state = await lookup(hash);
    if (state === "success") {
      log.info("stellar.submit.confirmed_after_timeout", { hash });
      return hash;
    }
    if (state === "failed") {
      throw new StellarTxFailedError(`Stellar tx ${hash} was included but failed.`, undefined, hash);
    }

    if (Date.now() >= maxTimeMs) continue; // expired envelopes are rejected; just watch for inclusion
    try {
      const res = await getHorizon().submitTransaction(tx);
      return res.hash;
    } catch (err) {
      const c = classify(err);
      if (c.kind === "failed") {
        // tx_bad_seq on a resubmission usually means our own envelope already consumed the sequence.
        if (c.codes.transaction === "tx_bad_seq" && (await lookup(hash)) === "success") return hash;
        throw toFailed(c);
      }
      if (c.kind === "rejected") throw err;
    }
  }

  if ((await lookup(hash)) === "success") return hash;
  throw new StellarTxExpiredError(hash);
}

/**
 * Optional pool of pre-funded channel accounts (STELLAR_CHANNEL_SECRETS, comma
 * separated). Each one is an independent sequence number, so N channels allow
 * N platform transactions per ledger instead of one.
 */
export function getChannelKeypairs(env: Record<string, string | undefined> = process.env): Keypair[] {
  return (env.STELLAR_CHANNEL_SECRETS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((secret) => Keypair.fromSecret(secret));
}

export interface PlatformTxContext {
  /** Freshly loaded account to pass to `new TransactionBuilder(...)`. */
  account: ConstructorParameters<typeof TransactionBuilder>[0];
  /**
   * Pass as `source` on every operation that needs the platform account's
   * authority. Undefined when the platform account is itself the tx source.
   */
  opSource: string | undefined;
}

const MAX_ATTEMPTS = 3;

/**
 * Builds, signs and submits a transaction on behalf of a shared platform
 * account (TREASURY / ISSUER / ESCROW) without sequence-number collisions.
 *
 * - With channel accounts configured, the tx source is a free channel (locked
 *   in Postgres) and the platform account only authorises its operations.
 * - Without channels, the platform account is the tx source and is serialised
 *   by a Postgres advisory lock across all serverless instances.
 *
 * `build` is called again on each attempt with a reloaded account, so it must be
 * side-effect free. `cosign` adds extra signatures (e.g. a buyer's Privy wallet).
 */
export async function submitPlatformTransaction(params: {
  role: PlatformRole;
  build: (ctx: PlatformTxContext) => Transaction;
  cosign?: (tx: Transaction) => Promise<unknown>;
  confirm?: ConfirmOptions;
}): Promise<{ hash: string; tx: Transaction }> {
  const signer = getPlatformKeypair(params.role);
  const channels = getChannelKeypairs();
  const byKey = new Map<string, Keypair>(
    (channels.length ? channels : [signer]).map((kp) => [`stellar:source:${kp.publicKey()}`, kp])
  );

  return withFirstAvailableLock([...byKey.keys()], async (key) => {
    const txSource = byKey.get(key)!;
    const usingChannel = txSource.publicKey() !== signer.publicKey();

    for (let attempt = 1; ; attempt++) {
      const account = await getHorizon().loadAccount(txSource.publicKey());
      const tx = params.build({ account, opSource: usingChannel ? signer.publicKey() : undefined });
      tx.sign(txSource);
      if (usingChannel) tx.sign(signer);
      if (params.cosign) await params.cosign(tx);

      try {
        const hash = await submitAndConfirm(tx, params.confirm);
        return { hash, tx };
      } catch (err) {
        // Both cases mean the tx was definitely not applied, so rebuilding is safe.
        const retryable =
          (err instanceof StellarTxFailedError && err.isBadSequence) || err instanceof StellarTxExpiredError;
        if (!retryable || attempt >= MAX_ATTEMPTS) throw err;
        log.warn("stellar.submit.retry", {
          role: params.role,
          attempt,
          reason: err instanceof Error ? err.name : "unknown",
        });
      }
    }
  });
}
