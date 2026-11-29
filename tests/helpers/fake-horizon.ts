import { Account, Keypair, type Transaction } from "@stellar/stellar-sdk";
import { vi } from "vitest";

export function horizonError(status: number | undefined, resultCodes?: { transaction?: string; operations?: string[] }) {
  return Object.assign(new Error(status ? `HTTP ${status}` : "socket hang up"), {
    response: status === undefined ? undefined : { status, data: resultCodes ? { extras: { result_codes: resultCodes } } : {} },
  });
}

const notFound = () => Object.assign(new Error("Not Found"), { response: { status: 404 } });

/**
 * Scriptable in-memory Horizon: tracks per-account sequence numbers and a
 * ledger of applied tx hashes, and lets tests queue submit outcomes.
 */
export function createFakeHorizon() {
  const sequences = new Map<string, bigint>();
  const ledger = new Map<string, { successful: boolean }>();
  const submitted: Transaction[] = [];
  /** Outcomes consumed per submit call; "apply" applies the tx normally. */
  const script: Array<"apply" | "apply-then-504" | "504" | "drop" | ((tx: Transaction) => never)> = [];

  const apply = (tx: Transaction) => {
    const hash = Buffer.from(tx.hash()).toString("hex");
    if (ledger.has(hash)) throw horizonError(400, { transaction: "tx_bad_seq" });
    const current = sequences.get(tx.source) ?? BigInt(0);
    if (BigInt(tx.sequence) !== current + BigInt(1)) throw horizonError(400, { transaction: "tx_bad_seq" });
    sequences.set(tx.source, current + BigInt(1));
    ledger.set(hash, { successful: true });
    return { hash };
  };

  const horizon = {
    sequences,
    ledger,
    submitted,
    script,
    fund(publicKey: string, seq = BigInt(100)) {
      sequences.set(publicKey, seq);
    },
    loadAccount: vi.fn(async (publicKey: string) => {
      const seq = sequences.get(publicKey);
      if (seq === undefined) throw notFound();
      return new Account(publicKey, seq.toString());
    }),
    submitTransaction: vi.fn(async (tx: Transaction) => {
      submitted.push(tx);
      const step = script.shift() ?? "apply";
      if (typeof step === "function") return step(tx);
      if (step === "504") throw horizonError(504);
      if (step === "drop") throw horizonError(undefined);
      const res = apply(tx);
      if (step === "apply-then-504") throw horizonError(504);
      return res;
    }),
    transactions: () => ({
      transaction: (hash: string) => ({
        call: async () => {
          const rec = ledger.get(hash);
          if (!rec) throw notFound();
          return { hash, successful: rec.successful };
        },
      }),
    }),
  };
  return horizon;
}

export type FakeHorizon = ReturnType<typeof createFakeHorizon>;

export const platformKeys = {
  TREASURY: Keypair.random(),
  ISSUER: Keypair.random(),
  ESCROW: Keypair.random(),
};
