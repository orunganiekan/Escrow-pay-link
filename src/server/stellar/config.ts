import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  NotFoundError,
} from "@stellar/stellar-sdk";

export type PlatformRole = "TREASURY" | "ISSUER" | "ESCROW";

export type StellarNetwork = "testnet" | "mainnet";

const NETWORK_DEFAULTS: Record<StellarNetwork, { passphrase: string; horizonUrl: string }> = {
  testnet: { passphrase: Networks.TESTNET, horizonUrl: "https://horizon-testnet.stellar.org" },
  mainnet: { passphrase: Networks.PUBLIC, horizonUrl: "https://horizon.stellar.org" },
};

/**
 * Resolves the Stellar network from the environment so Mainnet can be toggled
 * without code changes:
 *   STELLAR_NETWORK=testnet|mainnet   (default testnet; "public" is accepted for mainnet)
 *   STELLAR_HORIZON_URL               (optional override, e.g. a dedicated Horizon provider)
 *   STELLAR_NETWORK_PASSPHRASE        (optional override; must match the chosen network)
 */
export function resolveStellarNetwork(env: Record<string, string | undefined> = process.env): {
  network: StellarNetwork;
  passphrase: string;
  horizonUrl: string;
} {
  const raw = (env.STELLAR_NETWORK ?? "testnet").trim().toLowerCase();
  const network: StellarNetwork | null =
    raw === "testnet" ? "testnet" : raw === "mainnet" || raw === "public" ? "mainnet" : null;
  if (!network) {
    throw new Error(`Invalid STELLAR_NETWORK "${env.STELLAR_NETWORK}". Use "testnet" or "mainnet".`);
  }

  const defaults = NETWORK_DEFAULTS[network];
  const passphrase = env.STELLAR_NETWORK_PASSPHRASE?.trim() || defaults.passphrase;
  const otherNetwork = network === "mainnet" ? "testnet" : "mainnet";
  if (passphrase === NETWORK_DEFAULTS[otherNetwork].passphrase) {
    // Signing for one network while pointing at the other would make every tx fail with tx_bad_auth.
    throw new Error(
      `STELLAR_NETWORK_PASSPHRASE is the ${otherNetwork} passphrase but STELLAR_NETWORK=${network}.`
    );
  }

  return {
    network,
    passphrase,
    horizonUrl: (env.STELLAR_HORIZON_URL?.trim() || defaults.horizonUrl).replace(/\/+$/, ""),
  };
}

const resolved = resolveStellarNetwork();

export const STELLAR_NETWORK: StellarNetwork = resolved.network;
export const STELLAR_NETWORK_PASSPHRASE = resolved.passphrase;
export const HORIZON_URL = resolved.horizonUrl;
export const IS_MAINNET = STELLAR_NETWORK === "mainnet";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
/**
 * Transaction validity window. Kept well under the 30s route maxDuration so a
 * 504 can be resolved (poll + resubmit until expiry) inside one request.
 */
export const STELLAR_TX_TIMEOUT_SECONDS = Number(process.env.STELLAR_TX_TIMEOUT_SECONDS ?? "20");
/** Max fee per operation in stroops; raise on Mainnet during surge pricing. */
export const STELLAR_BASE_FEE = process.env.STELLAR_BASE_FEE?.trim() || (IS_MAINNET ? "10000" : "1000");

let cachedHorizon: Horizon.Server | null = null;

/**
 * Returns a shared Horizon client for the configured network.
 */
export function getHorizon(): Horizon.Server {
  if (!cachedHorizon) {
    cachedHorizon = new Horizon.Server(HORIZON_URL, {
      // Plain-HTTP Horizon is only allowed off Mainnet (e.g. a local quickstart node).
      allowHttp: !IS_MAINNET && HORIZON_URL.startsWith("http://"),
    });
  }
  return cachedHorizon;
}

/**
 * Loads one of the platform Keypairs from environment variables.
 */
export function getPlatformKeypair(role: PlatformRole): Keypair {
  const envName = `${role}_SECRET`;
  const secret = process.env[envName]?.trim();
  if (!secret) {
    throw new Error(`Missing ${envName} environment variable.`);
  }
  return Keypair.fromSecret(secret);
}

/**
 * Returns the test NGN asset issued by the platform ISSUER account.
 */
export function getNgnAsset(): Asset {
  return new Asset("NGN", getPlatformKeypair("ISSUER").publicKey());
}

/**
 * Formats a positive decimal amount to at most 7 decimal places for Stellar operations.
 */
export function formatStellarAmount(amount: string | number): string {
  const raw = typeof amount === "number" ? amount.toString() : amount.trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid Stellar amount: "${amount}"`);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Stellar amount must be positive: "${amount}"`);
  }
  const [whole, frac = ""] = raw.split(".");
  if (frac.length > 7) {
    return num.toFixed(7);
  }
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

/**
 * Returns true if a Horizon request threw a 404 NotFoundError.
 */
export function isHorizonNotFound(err: unknown): boolean {
  if (err instanceof NotFoundError) return true;
  return (err as { response?: { status?: number } }).response?.status === 404;
}
