import { afterEach, describe, expect, it, vi } from "vitest";

const sendOpsEmail = vi.fn(async () => ({ ok: true, mode: "gmail-smtp" as const }));
vi.mock("@/server/email", () => ({ sendOpsEmail }));

const { sendOpsAlert } = await import("@/server/alerts");

const alert = {
  event: "stellar.low_balance",
  subject: "Low XLM on TREASURY",
  text: "TREASURY has 10 XLM",
  dedupeKey: "k1",
};

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ALERT_WEBHOOK_URL;
  delete process.env.ALERT_EMAIL;
  delete process.env.ADMIN_EMAIL;
  sendOpsEmail.mockClear();
});

describe("sendOpsAlert", () => {
  it("always logs, and skips channels that are not configured", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendOpsAlert(alert)).toEqual({ webhook: false, email: false });
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({
      level: "error",
      msg: "stellar.low_balance",
    });
    expect(sendOpsEmail).not.toHaveBeenCalled();
  });

  it("posts to the webhook and emails ALERT_EMAIL", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    process.env.ALERT_WEBHOOK_URL = "https://hooks.example.com/x";
    process.env.ALERT_EMAIL = "ops@example.com";

    expect(await sendOpsAlert(alert)).toEqual({ webhook: true, email: true });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.text).toContain("Low XLM on TREASURY");
    expect(sendOpsEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "ops@example.com", subject: "[EscrowPay] Low XLM on TREASURY" })
    );
  });

  it("falls back to ADMIN_EMAIL and survives a webhook outage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); }));
    process.env.ALERT_WEBHOOK_URL = "https://hooks.example.com/x";
    process.env.ADMIN_EMAIL = "admin@example.com";

    expect(await sendOpsAlert(alert)).toEqual({ webhook: false, email: true });
    expect(sendOpsEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "admin@example.com" }));
  });
});
