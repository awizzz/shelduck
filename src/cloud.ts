/*
 * Shelduck's service (server/): signing in with GitHub, settings synced through the account,
 * and usage counts for people who said yes. The account's session token is kept in this
 * webview's storage; the GitHub token never comes here.
 */
import { isTauri } from "@tauri-apps/api/core";

export const SERVICE = "https://shelduck.awizz.space/api";
const ACCOUNT_KEY = "shelduck.account.v1";
const USAGE_KEY = "shelduck.usage.sent";
const DAY = 24 * 60 * 60 * 1000;

export interface Account {
  token: string;
  login: string;
  avatarUrl: string;
  /** Runs the service: sees usage, reports, and can remove extensions. */
  admin?: boolean;
}

export function loadAccount(): Account | null {
  try {
    const stored = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as Partial<Account> | null;
    return stored && typeof stored.token === "string" && typeof stored.login === "string" ? { token: stored.token, login: stored.login, avatarUrl: stored.avatarUrl ?? "", admin: stored.admin === true } : null;
  } catch {
    return null;
  }
}

export function saveAccount(account: Account | null): void {
  try {
    if (account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // Without storage, the account lasts until the window closes.
  }
}

export const isAccountKey = (key: string) => key === ACCOUNT_KEY;

export class ServiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** A request to the service; its error message, when it says one, becomes the error's. */
export async function service<T>(method: string, path: string, { token, body, fetcher = fetch }: { token?: string; body?: unknown; fetcher?: typeof fetch } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetcher(`${SERVICE}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ServiceError("Shelduck's service can't be reached. Check the connection.", 0);
  }
  const json = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new ServiceError(json.error ?? `The service answered ${response.status}.`, response.status);
  return json as T;
}

export interface DeviceSignIn {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

/**
 * Signs in: `onCode` gets the code to type on GitHub's page; the promise resolves once the
 * user said yes there, or rejects when they said no, the code expired, or `signal` aborted.
 */
export async function signIn(onCode: (started: DeviceSignIn) => void, signal: AbortSignal, fetcher: typeof fetch = fetch, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<Account> {
  const started = await service<DeviceSignIn>("POST", "/auth/device", { fetcher });
  onCode(started);
  let interval = Math.max(1, started.interval) * 1000;
  const giveUpAt = Date.now() + started.expiresIn * 1000;
  while (Date.now() < giveUpAt) {
    await wait(interval);
    if (signal.aborted) throw new ServiceError("Signing in was stopped.", 0);
    const answer = await service<{ status: string; token?: string; login?: string; avatarUrl?: string }>("POST", "/auth/poll", { body: { deviceCode: started.deviceCode }, fetcher });
    if (answer.status === "signed-in" && answer.token && answer.login) return { token: answer.token, login: answer.login, avatarUrl: answer.avatarUrl ?? "" };
    if (answer.status === "slow_down") interval += 5000;
    if (answer.status === "denied") throw new ServiceError("GitHub said no: you're not signed in.", 0);
    if (answer.status === "expired") break;
  }
  throw new ServiceError("The code expired. Try again.", 0);
}

/** The usage report: what's on, never what's done. */
export interface UsageReport {
  version: string;
  os: string;
  arch: string;
  language: string;
  features: string[];
}

/** Sends `report` once a day at most. Nothing happens outside the desktop app. */
export async function sendUsage(report: UsageReport, now = Date.now(), fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!isTauri() && fetcher === fetch) return false;
  let last = 0;
  try {
    last = Number(localStorage.getItem(USAGE_KEY)) || 0;
  } catch {
    // Without storage, the app sends at most once a run.
  }
  if (now - last < DAY && now >= last) return false;
  try {
    localStorage.setItem(USAGE_KEY, String(now));
  } catch {
    // Same as above.
  }
  await service("POST", "/usage", { body: report, fetcher }).catch(() => undefined);
  return true;
}
