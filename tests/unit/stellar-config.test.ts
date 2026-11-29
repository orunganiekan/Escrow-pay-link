import { Networks } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { resolveStellarNetwork } from "@/server/stellar/config";

describe("resolveStellarNetwork", () => {
  it("defaults to testnet", () => {
    expect(resolveStellarNetwork({})).toEqual({
      network: "testnet",
      passphrase: Networks.TESTNET,
      horizonUrl: "https://horizon-testnet.stellar.org",
    });
  });

  it("switches to mainnet from the environment alone", () => {
    for (const value of ["mainnet", "MAINNET", "public"]) {
      expect(resolveStellarNetwork({ STELLAR_NETWORK: value })).toEqual({
        network: "mainnet",
        passphrase: Networks.PUBLIC,
        horizonUrl: "https://horizon.stellar.org",
      });
    }
  });

  it("accepts a custom Horizon provider", () => {
    const cfg = resolveStellarNetwork({
      STELLAR_NETWORK: "mainnet",
      STELLAR_HORIZON_URL: "https://horizon.example-provider.io/",
    });
    expect(cfg.horizonUrl).toBe("https://horizon.example-provider.io");
  });

  it("rejects unknown networks and mismatched passphrases", () => {
    expect(() => resolveStellarNetwork({ STELLAR_NETWORK: "futurenet" })).toThrow(/Invalid STELLAR_NETWORK/);
    expect(() =>
      resolveStellarNetwork({ STELLAR_NETWORK: "mainnet", STELLAR_NETWORK_PASSPHRASE: Networks.TESTNET })
    ).toThrow(/testnet passphrase/);
    expect(() =>
      resolveStellarNetwork({ STELLAR_NETWORK: "testnet", STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC })
    ).toThrow(/mainnet passphrase/);
  });
});
