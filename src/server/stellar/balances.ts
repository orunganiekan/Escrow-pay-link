import { getHorizon, getPlatformKeypair, IS_MAINNET, isHorizonNotFound, type PlatformRole } from "./config";
import { getChannelKeypairs } from "./submit";

/** Stellar base reserve per ledger entry, in XLM (protocol parameter, 0.5 since 2019). */
const BASE_RESERVE_XLM = 0.5;
/** XLM TREASURY spends per buyer/vendor account it activates (see accounts.ts). */
export const XLM_PER_ACCOUNT = 3;

const DEFAULT_MIN_XLM: Record<"TREASURY" | "ISSUER" | "ESCROW" | "CHANNEL", { mainnet: number; testnet: number }> = {
  TREASURY: { mainnet: 300, testnet: 50 },
  ISSUER: { mainnet: 10, testnet: 5 },
  ESCROW: { mainnet: 20, testnet: 5 },
  CHANNEL: { mainnet: 5, testnet: 2 },
};

export function minXlmFor(kind: keyof typeof DEFAULT_MIN_XLM, env: Record<string, string | undefined> = process.env): number {
  const raw = env[`${kind}_MIN_XLM`];
  const parsed = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return DEFAULT_MIN_XLM[kind][IS_MAINNET ? "mainnet" : "testnet"];
}

export interface BalanceReport {
  label: string;
  publicKey: string;
  /** Total native balance. */
  balanceXlm: number;
  /** Balance minus the locked minimum reserve and selling liabilities. */
  spendableXlm: number;
  thresholdXlm: number;
  ok: boolean;
  missing?: boolean;
}

interface HorizonAccountLike {
  balances: Array<{ asset_type: string; balance: string; selling_liabilities?: string }>;
  subentry_count: number;
  num_sponsoring?: number;
  num_sponsored?: number;
}

/** Spendable XLM = balance − (2 + subentries + sponsoring − sponsored) × base reserve − selling liabilities. */
export function spendableXlm(account: HorizonAccountLike): { balance: number; spendable: number } {
  const native = account.balances.find((b) => b.asset_type === "native");
  const balance = Number(native?.balance ?? "0");
  const liabilities = Number(native?.selling_liabilities ?? "0");
  const entries = 2 + account.subentry_count + (account.num_sponsoring ?? 0) - (account.num_sponsored ?? 0);
  const spendable = balance - entries * BASE_RESERVE_XLM - liabilities;
  return { balance, spendable: Math.max(0, Math.round(spendable * 1e7) / 1e7) };
}

async function report(label: string, publicKey: string, thresholdXlm: number): Promise<BalanceReport> {
  try {
    const account = await getHorizon().loadAccount(publicKey);
    const { balance, spendable } = spendableXlm(account);
    return { label, publicKey, balanceXlm: balance, spendableXlm: spendable, thresholdXlm, ok: spendable >= thresholdXlm };
  } catch (err) {
    if (!isHorizonNotFound(err)) throw err;
    return { label, publicKey, balanceXlm: 0, spendableXlm: 0, thresholdXlm, ok: false, missing: true };
  }
}

/** Reads spendable XLM for every platform account and channel against its alert threshold. */
export async function checkPlatformBalances(): Promise<BalanceReport[]> {
  const roles: PlatformRole[] = ["TREASURY", "ISSUER", "ESCROW"];
  return Promise.all([
    ...roles.map((role) => report(role, getPlatformKeypair(role).publicKey(), minXlmFor(role))),
    ...getChannelKeypairs().map((kp, i) => report(`CHANNEL_${i + 1}`, kp.publicKey(), minXlmFor("CHANNEL"))),
  ]);
}
