import { Keypair, Operation, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHorizon, horizonError, platformKeys, type FakeHorizon } from "../helpers/fake-horizon";

let horizon: FakeHorizon;

vi.mock("@/server/stellar/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/stellar/config")>()),
  getHorizon: () => horizon,
}));

// In-memory stand-in for the Postgres advisory lock: same contract
// (first free key, else wait), plus overlap detection for the tests.
const held = new Set<string>();
const waiters = new Map<string, Array<() => void>>();
vi.mock("@/server/locks", () => ({
  withFirstAvailableLock: async <T,>(keys: string[], fn: (key: string) => Promise<T>) => {
    let key = keys.find((k) => !held.has(k));
    if (!key) {
      key = keys[0];
      while (held.has(key)) await new Promise<void>((r) => waiters.set(key!, [...(waiters.get(key!) ?? []), r]));
    }
    held.add(key);
    try {
      return await fn(key);
    } finally {
      held.delete(key);
      waiters.get(key)?.shift()?.();
    }
  },
}));

const { submitAndConfirm, submitPlatformTransaction, StellarTxExpiredError, StellarTxFailedError } = await import(
  "@/server/stellar/submit"
);
const { STELLAR_NETWORK_PASSPHRASE } = await import("@/server/stellar/config");

const FAST = { pollMs: 1, graceMs: 20 };
const dest = Keypair.random().publicKey();

function buildPayment(account: ConstructorParameters<typeof TransactionBuilder>[0], opSource?: string, timeout = 20) {
  return new TransactionBuilder(account, { fee: "100", networkPassphrase: STELLAR_NETWORK_PASSPHRASE })
    .addOperation(Operation.createAccount({ source: opSource, destination: dest, startingBalance: "3" }))
    .setTimeout(timeout)
    .build();
}

async function signedTreasuryTx(timeout = 20): Promise<Transaction> {
  const account = await horizon.loadAccount(platformKeys.TREASURY.publicKey());
  const tx = buildPayment(account, undefined, timeout);
  tx.sign(platformKeys.TREASURY);
  return tx;
}

beforeEach(() => {
  horizon = createFakeHorizon();
  horizon.fund(platformKeys.TREASURY.publicKey());
  for (const [role, kp] of Object.entries(platformKeys)) process.env[`${role}_SECRET`] = kp.secret();
  delete process.env.STELLAR_CHANNEL_SECRETS;
});
afterEach(() => vi.useRealTimers());

describe("submitAndConfirm", () => {
  it("returns the hash on a normal submit", async () => {
    const tx = await signedTreasuryTx();
    expect(await submitAndConfirm(tx, FAST)).toBe(Buffer.from(tx.hash()).toString("hex"));
  });

  it("raises result codes as StellarTxFailedError", async () => {
    horizon.script.push(() => {
      throw horizonError(400, { transaction: "tx_failed", operations: ["op_underfunded"] });
    });
    const err = await submitAndConfirm(await signedTreasuryTx(), FAST).catch((e) => e);
    expect(err).toBeInstanceOf(StellarTxFailedError);
    expect(err.resultCodes.operations).toEqual(["op_underfunded"]);
  });

  it("treats a 504 for a tx that actually landed as success, without double-applying", async () => {
    horizon.script.push("apply-then-504");
    const tx = await signedTreasuryTx();
    expect(await submitAndConfirm(tx, FAST)).toBe(Buffer.from(tx.hash()).toString("hex"));
    expect(horizon.ledger.size).toBe(1);
    expect(horizon.sequences.get(platformKeys.TREASURY.publicKey())).toBe(BigInt(101));
  });

  it("re-submits the same envelope after a 504 when the tx is not in a ledger yet", async () => {
    horizon.script.push("504", "drop");
    const tx = await signedTreasuryTx();
    await submitAndConfirm(tx, FAST);
    expect(horizon.submitted).toHaveLength(3);
    const hashes = new Set(horizon.submitted.map((t) => Buffer.from(t.hash()).toString("hex")));
    expect(hashes.size).toBe(1); // never a new sequence number while the old one might land
    expect(horizon.ledger.size).toBe(1);
  });

  it("gives up with StellarTxExpiredError once the time bounds pass unconfirmed", async () => {
    horizon.script.push(...Array(50).fill("504"));
    const err = await submitAndConfirm(await signedTreasuryTx(1), { pollMs: 50, graceMs: 50 }).catch((e) => e);
    expect(err).toBeInstanceOf(StellarTxExpiredError);
    expect(horizon.ledger.size).toBe(0);
  });

  it("refuses transactions without a maxTime", async () => {
    const account = await horizon.loadAccount(platformKeys.TREASURY.publicKey());
    const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: STELLAR_NETWORK_PASSPHRASE })
      .addOperation(Operation.createAccount({ destination: dest, startingBalance: "3" }))
      .setTimeout(0)
      .build();
    await expect(submitAndConfirm(tx, FAST)).rejects.toThrow(/maxTime/);
  });
});

describe("submitPlatformTransaction", () => {
  it("rebuilds with a fresh sequence after tx_bad_seq", async () => {
    const treasury = platformKeys.TREASURY.publicKey();
    let builds = 0;
    horizon.script.push((tx) => {
      // Someone else (e.g. a script) used the sequence first.
      horizon.sequences.set(treasury, BigInt(tx.sequence));
      throw horizonError(400, { transaction: "tx_bad_seq" });
    });

    const { hash } = await submitPlatformTransaction({
      role: "TREASURY",
      build: ({ account, opSource }) => {
        builds++;
        return buildPayment(account, opSource);
      },
      confirm: FAST,
    });
    expect(builds).toBe(2);
    expect(horizon.ledger.has(hash)).toBe(true);
  });

  it("does not retry failures that are not sequence/expiry related", async () => {
    let builds = 0;
    horizon.script.push(() => {
      throw horizonError(400, { transaction: "tx_insufficient_fee" });
    });
    await expect(
      submitPlatformTransaction({
        role: "TREASURY",
        build: ({ account, opSource }) => (builds++, buildPayment(account, opSource)),
        confirm: FAST,
      })
    ).rejects.toBeInstanceOf(StellarTxFailedError);
    expect(builds).toBe(1);
  });

  it("serialises concurrent TREASURY transactions so none collide on sequence numbers", async () => {
    // Slow ledger: each submit takes a few ms, so unserialised callers would share a sequence.
    horizon.submitTransaction.mockImplementation(async (tx: Transaction) => {
      horizon.submitted.push(tx);
      await new Promise((r) => setTimeout(r, 5));
      const current = horizon.sequences.get(tx.source)!;
      if (BigInt(tx.sequence) !== current + BigInt(1)) throw horizonError(400, { transaction: "tx_bad_seq" });
      horizon.sequences.set(tx.source, current + BigInt(1));
      const hash = Buffer.from(tx.hash()).toString("hex");
      horizon.ledger.set(hash, { successful: true });
      return { hash };
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        submitPlatformTransaction({
          role: "TREASURY",
          build: ({ account, opSource }) => buildPayment(account, opSource),
          confirm: FAST,
        })
      )
    );
    expect(new Set(results.map((r) => r.hash)).size).toBe(8);
    expect(horizon.submitted).toHaveLength(8); // zero tx_bad_seq retries
    expect(horizon.sequences.get(platformKeys.TREASURY.publicKey())).toBe(BigInt(108));
  });

  it("uses a channel account as tx source with the platform account authorising the ops", async () => {
    const channels = [Keypair.random(), Keypair.random()];
    for (const c of channels) horizon.fund(c.publicKey(), BigInt(500));
    process.env.STELLAR_CHANNEL_SECRETS = channels.map((c) => c.secret()).join(",");

    const { tx } = await submitPlatformTransaction({
      role: "TREASURY",
      build: ({ account, opSource }) => buildPayment(account, opSource),
      confirm: FAST,
    });

    expect(channels.map((c) => c.publicKey())).toContain(tx.source);
    expect(tx.operations[0].source).toBe(platformKeys.TREASURY.publicKey());
    expect(tx.signatures).toHaveLength(2);
    // TREASURY's own sequence is untouched, so it never contends.
    expect(horizon.sequences.get(platformKeys.TREASURY.publicKey())).toBe(BigInt(100));
  });

  it("adds co-signatures (e.g. the buyer's Privy wallet)", async () => {
    const buyer = Keypair.random();
    const { tx } = await submitPlatformTransaction({
      role: "TREASURY",
      build: ({ account, opSource }) => buildPayment(account, opSource),
      cosign: async (t) => t.sign(buyer),
      confirm: FAST,
    });
    expect(tx.signatures).toHaveLength(2);
  });
});
