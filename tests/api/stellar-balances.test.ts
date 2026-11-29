import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformKeys } from "../helpers/fake-horizon";

type AccountFixture = { native: string; subentries?: number; liabilities?: string };
const accounts = new Map<string, AccountFixture>();

vi.mock("@/server/stellar/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/stellar/config")>()),
  getHorizon: () => ({
    loadAccount: async (id: string) => {
      const a = accounts.get(id);
      if (!a) throw Object.assign(new Error("Not Found"), { response: { status: 404 } });
      return {
        balances: [
          { asset_type: "credit_alphanum4", balance: "1000" },
          { asset_type: "native", balance: a.native, selling_liabilities: a.liabilities ?? "0" },
        ],
        subentry_count: a.subentries ?? 0,
        num_sponsoring: 0,
        num_sponsored: 0,
      };
    },
  }),
}));

const sendOpsAlert = vi.fn(async () => ({ webhook: true, email: true }));
vi.mock("@/server/alerts", () => ({ sendOpsAlert }));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

const { spendableXlm, minXlmFor } = await import("@/server/stellar/balances");
const { GET } = await import("@/app/api/cron/stellar-balances/route");

const cronRequest = (secret = "cron-test-secret") =>
  new Request("http://test/api/cron/stellar-balances", { headers: { authorization: `Bearer ${secret}` } });

beforeEach(() => {
  accounts.clear();
  sendOpsAlert.mockClear();
  for (const [role, kp] of Object.entries(platformKeys)) process.env[`${role}_SECRET`] = kp.secret();
  delete process.env.STELLAR_CHANNEL_SECRETS;
  process.env.CRON_SECRET = "cron-test-secret";
  accounts.set(platformKeys.TREASURY.publicKey(), { native: "500", subentries: 0 });
  accounts.set(platformKeys.ISSUER.publicKey(), { native: "50" });
  accounts.set(platformKeys.ESCROW.publicKey(), { native: "50", subentries: 1 });
});
afterEach(() => {
  delete process.env.TREASURY_MIN_XLM;
});

describe("spendableXlm", () => {
  it("subtracts the minimum reserve and selling liabilities", () => {
    const account = {
      balances: [{ asset_type: "native", balance: "10.0000000", selling_liabilities: "1.5" }],
      subentry_count: 3, // (2 + 3) × 0.5 = 2.5 XLM reserved
      num_sponsoring: 1, // +0.5
      num_sponsored: 0,
    };
    expect(spendableXlm(account)).toEqual({ balance: 10, spendable: 5.5 });
  });

  it("never reports a negative balance", () => {
    expect(spendableXlm({ balances: [{ asset_type: "native", balance: "0.5" }], subentry_count: 0 }).spendable).toBe(0);
  });
});

describe("minXlmFor", () => {
  it("reads per-role overrides and falls back to network defaults", () => {
    expect(minXlmFor("TREASURY", { TREASURY_MIN_XLM: "123" })).toBe(123);
    expect(minXlmFor("TREASURY", { TREASURY_MIN_XLM: "nope" })).toBe(50); // testnet default
    expect(minXlmFor("ESCROW", {})).toBe(5);
  });
});

describe("GET /api/cron/stellar-balances", () => {
  it("requires the cron secret", async () => {
    expect((await GET(cronRequest("wrong"))).status).toBe(401);
    expect((await GET(new Request("http://test"))).status).toBe(401);
  });

  it("reports healthy balances without alerting", async () => {
    const res = await GET(cronRequest());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.accounts.map((a: { label: string }) => a.label)).toEqual(["TREASURY", "ISSUER", "ESCROW"]);
    expect(sendOpsAlert).not.toHaveBeenCalled();
  });

  it("alerts when TREASURY falls below its threshold", async () => {
    process.env.TREASURY_MIN_XLM = "600";
    const res = await GET(cronRequest());
    expect(res.status).toBe(503);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const alert = (sendOpsAlert.mock.calls[0] as unknown as [{ subject: string; text: string }])[0];
    expect(alert.subject).toContain("TREASURY");
    expect(alert.text).toContain("499.00 XLM spendable");
    expect(alert.text).toContain("about 166 more checkouts/signups");
  });

  it("alerts on a low ESCROW account and on missing channel accounts", async () => {
    accounts.set(platformKeys.ESCROW.publicKey(), { native: "3", subentries: 1 }); // 1.5 spendable
    const channel = Keypair.random();
    process.env.STELLAR_CHANNEL_SECRETS = channel.secret();

    const res = await GET(cronRequest());
    expect(res.status).toBe(503);
    const alert = (sendOpsAlert.mock.calls[0] as unknown as [{ subject: string; text: string }])[0];
    expect(alert.subject).toContain("ESCROW");
    expect(alert.subject).toContain("CHANNEL_1");
    expect(alert.text).toContain("account not found");
  });
});
