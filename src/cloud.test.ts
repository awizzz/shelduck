import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendUsage, service, signIn, type UsageReport } from "./cloud";

const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("Shelduck's service", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("passes the service's own words on when it refuses", async () => {
    const fetcher = vi.fn(() => json(409, { error: "Version 1.0.0 isn't newer than 1.0.0." })) as unknown as typeof fetch;
    await expect(service("POST", "/extensions", { body: {}, fetcher })).rejects.toThrow("isn't newer");
    const offline = vi.fn(() => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch;
    await expect(service("GET", "/extensions", { fetcher: offline })).rejects.toThrow("can't be reached");
  });

  it("signs in once GitHub says yes, waiting longer when told to", async () => {
    const answers = [{ status: "pending" }, { status: "slow_down" }, { status: "signed-in", token: "t".repeat(43), login: "zoe", avatarUrl: "" }];
    const fetcher = vi.fn((url: string) => url.endsWith("/auth/device")
      ? json(200, { deviceCode: "d", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", interval: 5, expiresIn: 900 })
      : json(200, answers.shift())) as unknown as typeof fetch;
    const waits: number[] = [];
    let shown = "";
    const account = await signIn((started) => { shown = started.userCode; }, new AbortController().signal, fetcher, async (ms) => { waits.push(ms); });
    expect(shown).toBe("ABCD-1234");
    expect(account.login).toBe("zoe");
    expect(waits).toEqual([5000, 5000, 10000]);
  });

  it("stops when GitHub says no", async () => {
    const fetcher = vi.fn((url: string) => url.endsWith("/auth/device")
      ? json(200, { deviceCode: "d", userCode: "X", verificationUri: "u", interval: 1, expiresIn: 60 })
      : json(200, { status: "denied" })) as unknown as typeof fetch;
    await expect(signIn(() => undefined, new AbortController().signal, fetcher, async () => undefined)).rejects.toThrow("GitHub said no");
  });

  it("sends usage once a day at most", async () => {
    const fetcher = vi.fn(() => json(202, {})) as unknown as typeof fetch;
    const report: UsageReport = { version: "3.5.0", os: "linux", arch: "x64", language: "fr", features: [] };
    const day = 24 * 60 * 60 * 1000;
    expect(await sendUsage(report, 10 * day, fetcher)).toBe(true);
    expect(await sendUsage(report, 10 * day + 1000, fetcher)).toBe(false);
    expect(await sendUsage(report, 11 * day + 1, fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
