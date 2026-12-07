// node --test server/
import assert from "node:assert/strict";
import { test } from "node:test";
import { createService } from "./app.mjs";
import { openDatabase } from "./db.mjs";

function setup() {
  let clock = Date.UTC(2026, 11, 4, 12);
  const polls = [];
  const github = {
    start: async () => ({ device_code: "dev-1", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 }),
    poll: async (code) => {
      polls.push(code);
      return polls.length === 1 ? { error: "authorization_pending" } : { access_token: "gho_x" };
    },
    user: async () => ({ id: 42, login: "Zoe", avatarUrl: "https://avatars.githubusercontent.com/u/42" }),
  };
  const handle = createService({ db: openDatabase(":memory:"), github, admins: ["zoe"], now: () => clock });
  const call = (method, path, { body = null, token, ip = "1.2.3.4" } = {}) => {
    const url = new URL(path, "http://x");
    return handle({ method, path: url.pathname, query: url.searchParams, headers: token ? { authorization: `Bearer ${token}` } : {}, body, ip });
  };
  const signIn = async () => {
    await call("POST", "/api/auth/device");
    await call("POST", "/api/auth/poll", { body: { deviceCode: "dev-1" } });
    return (await call("POST", "/api/auth/poll", { body: { deviceCode: "dev-1" } })).json.token;
  };
  return { call, signIn, advance: (ms) => { clock += ms; } };
}

const extension = (version = "1.0.0", extra = {}) => ({
  id: "nord-plus",
  name: "Nord Plus",
  version,
  description: "Nord, with a warmer accent.",
  contributes: { themes: [{ id: "nord-plus", name: "Nord Plus" }] },
  ...extra,
});

test("signing in with GitHub's device flow, then out", async () => {
  const { call } = setup();
  const started = await call("POST", "/api/auth/device");
  assert.equal(started.json.userCode, "ABCD-1234");
  assert.equal((await call("POST", "/api/auth/poll", { body: { deviceCode: "dev-1" } })).json.status, "pending");
  const signed = await call("POST", "/api/auth/poll", { body: { deviceCode: "dev-1" } });
  assert.equal(signed.json.status, "signed-in");
  assert.equal(signed.json.login, "Zoe");
  assert.ok(!JSON.stringify(signed.json).includes("gho_x"), "GitHub's token stays on the server");
  const token = signed.json.token;
  assert.equal((await call("GET", "/api/account", { token })).json.login, "Zoe");
  await call("POST", "/api/auth/sign-out", { token });
  assert.equal((await call("GET", "/api/account", { token })).status, 401);
});

test("settings synced through the account, and gone with it", async () => {
  const { call, signIn } = setup();
  const token = await signIn();
  assert.deepEqual((await call("GET", "/api/settings", { token })).json, { settings: null, savedAt: 0 });
  await call("PUT", "/api/settings", { token, body: { settings: { fontSize: 15 }, savedAt: 1000 } });
  assert.deepEqual((await call("GET", "/api/settings", { token })).json, { settings: { fontSize: 15 }, savedAt: 1000 });
  assert.equal((await call("PUT", "/api/settings", { token, body: { settings: [1], savedAt: 1 } })).status, 400);
  await call("DELETE", "/api/account", { token });
  assert.equal((await call("GET", "/api/settings", { token })).status, 401);
});

test("usage counts add up per day, without anything that tells who", async () => {
  const { call, signIn } = setup();
  const report = { version: "3.5.0", os: "linux", arch: "x64", language: "fr", features: ["tabGroups", "history", "<script>"], machine: "zoe-laptop" };
  await call("POST", "/api/usage", { body: report, ip: "1.1.1.1" });
  await call("POST", "/api/usage", { body: { ...report, os: "windows" }, ip: "2.2.2.2" });
  const token = await signIn();
  const { rows, daily } = (await call("GET", "/api/admin/usage", { token })).json;
  assert.deepEqual(daily.map((row) => [row.day, row.count]), [["2026-12-04", 2]]);
  assert.equal((await call("GET", "/api/account", { token })).json.admin, true);
  const count = (metric, value) => rows.find((row) => row.metric === metric && row.value === value)?.count;
  assert.equal(count("os", "linux"), 1);
  assert.equal(count("feature", "tabGroups"), 2);
  assert.equal(count("feature", "<script>"), undefined);
  assert.ok(!JSON.stringify(rows).includes("zoe-laptop"));
});

test("publishing, finding, installing and reporting extensions", async () => {
  const { call, signIn } = setup();
  assert.equal((await call("POST", "/api/extensions", { body: { package: extension() } })).status, 401);
  const token = await signIn();
  assert.equal((await call("POST", "/api/extensions", { token, body: { package: extension() } })).status, 201);
  assert.equal((await call("POST", "/api/extensions", { token, body: { package: extension("1.0.0") } })).status, 409);
  assert.equal((await call("POST", "/api/extensions", { token, body: { package: extension("1.1.0") } })).status, 201);
  assert.match((await call("POST", "/api/extensions", { token, body: { package: extension("1.2.0", { plugin: { code: "x", permissions: ["files:delete"] } }) } })).json.error, /Permissions/);
  const found = (await call("GET", "/api/extensions?q=warmer")).json.extensions;
  assert.deepEqual(found.map((item) => [item.id, item.version, item.author]), [["nord-plus", "1.1.0", "Zoe"]]);
  const installed = await call("GET", "/api/extensions/nord-plus/package");
  assert.equal(installed.json.package.version, "1.1.0");
  assert.equal((await call("GET", "/api/extensions/nord-plus")).json.installs, 1);
  assert.equal((await call("POST", "/api/extensions/nord-plus/report", { body: { reason: "Steals the clipboard" } })).status, 201);
  const [report] = (await call("GET", "/api/admin/reports", { token })).json.reports;
  assert.deepEqual([report.id, report.name, report.reason], ["nord-plus", "Nord Plus", "Steals the clipboard"]);
  await call("DELETE", `/api/admin/reports/${report.report}`, { token });
  assert.equal((await call("GET", "/api/admin/reports", { token })).json.reports.length, 0);
  assert.equal((await call("DELETE", "/api/extensions/nord-plus", { token })).status, 200);
  assert.equal((await call("GET", "/api/extensions/nord-plus")).status, 404);
});
