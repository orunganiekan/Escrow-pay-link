/**
 * Creates a pool of channel accounts funded by TREASURY so concurrent
 * platform transactions each get their own sequence number.
 *
 *   npx tsx scripts/create-channels.ts 5            # 5 channels, 5 XLM each
 *   npx tsx scripts/create-channels.ts 5 10         # 5 channels, 10 XLM each
 *
 * Prints a STELLAR_CHANNEL_SECRETS line to add to .env.local and Vercel. The
 * channels only pay fees, so a few XLM each lasts thousands of transactions.
 */
import "./load-env";
import { Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  getHorizon,
  getPlatformKeypair,
  STELLAR_BASE_FEE,
  STELLAR_NETWORK,
  STELLAR_NETWORK_PASSPHRASE,
  STELLAR_TX_TIMEOUT_SECONDS,
} from "../src/server/stellar/config";
import { getChannelKeypairs, submitAndConfirm } from "../src/server/stellar/submit";

async function main() {
  const count = Number(process.argv[2] ?? "5");
  const startingXlm = process.argv[3] ?? "5";
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    console.error("Usage: npx tsx scripts/create-channels.ts <count 1-50> [startingXlm]");
    process.exit(1);
  }

  const treasury = getPlatformKeypair("TREASURY");
  const channels = Array.from({ length: count }, () => Keypair.random());
  console.log(
    `[channels] Creating ${count} channel accounts on ${STELLAR_NETWORK} with ${startingXlm} XLM each from TREASURY ${treasury.publicKey()}`
  );

  // One tx, one sequence number; createAccount ops are atomic as a batch.
  const account = await getHorizon().loadAccount(treasury.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: STELLAR_BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  });
  for (const kp of channels) {
    builder.addOperation(
      Operation.createAccount({ destination: kp.publicKey(), startingBalance: startingXlm })
    );
  }
  const tx = builder.setTimeout(STELLAR_TX_TIMEOUT_SECONDS).build();
  tx.sign(treasury);
  const hash = await submitAndConfirm(tx);
  console.log(`[channels] Created in tx ${hash}`);

  const all = [...getChannelKeypairs(), ...channels].map((kp) => kp.secret());
  console.log("\n=== Add to .env.local and Vercel (includes any existing channels) ===");
  console.log(`STELLAR_CHANNEL_SECRETS="${all.join(",")}"`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
