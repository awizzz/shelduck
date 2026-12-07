// The service the app talks to: signing in with GitHub, settings synced through an account,
// anonymous usage counts, and the extensions registry. Every request comes as
// { method, path, query, headers, body, ip } and gets { status, json }.

import { createHash, randomBytes } from "node:crypto";
import { checkPackage, compareVersions } from "./extensions.mjs";

const SESSION_DAYS = 180;
const MAX_SETTINGS = 512 * 1024;
const DAY = 24 * 60 * 60 * 1000;

const hash = (token) => createHash("sha256").update(token).digest("hex");
const reply = (status, json) => ({ status, json });
const fail = (status, error) => reply(status, { error });

/** A few requests a minute per key, kept in memory: enough to stop a loop, not a server farm. */
function limiter(perWindow, windowMs, now) {
  const seen = new Map();
  return (key) => {
    const at = now();
    const entry = seen.get(key);
    if (!entry || at - entry.start > windowMs) {
      seen.set(key, { start: at, count: 1 });
      if (seen.size > 10_000) seen.clear();
      return true;
    }
    entry.count += 1;
    return entry.count <= perWindow;
  };
}

const USAGE_FIELDS = {
  version: /^\d+\.\d+\.\d+$/,
  os: /^(windows|linux|macos)$/,
  arch: /^(x64|arm64)$/,
  language: /^[a-z]{2}$/,
};
const FEATURE = /^[a-z][a-zA-Z0-9-]{0,39}$/;

export function createService({ db, github, admins = [], now = Date.now }) {
  const sessionFor = (headers) => {
    const token = /^Bearer (\S{20,200})$/.exec(headers.authorization ?? "")?.[1];
    if (!token) return null;
    const row = db.prepare("SELECT s.user_id, s.used_at, u.login, u.avatar_url FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?").get(hash(token));
    if (!row) return null;
    if (now() - row.used_at > SESSION_DAYS * DAY) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
      return null;
    }
    if (now() - row.used_at > DAY) db.prepare("UPDATE sessions SET used_at = ? WHERE token_hash = ?").run(now(), hash(token));
    return { userId: row.user_id, login: row.login, avatarUrl: row.avatar_url, token };
  };

  const startLimit = limiter(10, 60_000, now);
  const usageLimit = limiter(5, 60 * 60_000, now);
  const publishLimit = limiter(20, DAY, now);
  const reportLimit = limiter(10, 60 * 60_000, now);

  const signIn = (profile) => {
    db.prepare("INSERT INTO users (github_id, login, avatar_url, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(github_id) DO UPDATE SET login = excluded.login, avatar_url = excluded.avatar_url")
      .run(profile.id, profile.login, profile.avatarUrl, now());
    const user = db.prepare("SELECT id FROM users WHERE github_id = ?").get(profile.id);
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, used_at) VALUES (?, ?, ?, ?)").run(hash(token), user.id, now(), now());
    return { token, login: profile.login, avatarUrl: profile.avatarUrl };
  };

  const isAdmin = (session) => admins.includes(session.login.toLowerCase());

  const listing = (row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    author: row.login,
    version: row.latest,
    kinds: JSON.parse(row.kinds),
    permissions: JSON.parse(row.permissions),
    installs: row.installs,
    updatedAt: row.updated_at,
  });

  const routes = {
    // Signing in: GitHub's device flow, run from here so the GitHub token never reaches
    // the app and is never stored.
    "POST /api/auth/device": async ({ ip }) => {
      if (!github) return fail(503, "Signing in isn't set up on this server yet.");
      if (!startLimit(ip)) return fail(429, "Too many tries. Wait a minute.");
      const started = await github.start();
      return reply(200, { deviceCode: started.device_code, userCode: started.user_code, verificationUri: started.verification_uri, interval: started.interval ?? 5, expiresIn: started.expires_in ?? 900 });
    },
    "POST /api/auth/poll": async ({ body }) => {
      if (!github) return fail(503, "Signing in isn't set up on this server yet.");
      if (typeof body?.deviceCode !== "string" || body.deviceCode.length > 200) return fail(400, "No sign-in to check.");
      const answer = await github.poll(body.deviceCode);
      if (answer.error === "authorization_pending") return reply(200, { status: "pending" });
      if (answer.error === "slow_down") return reply(200, { status: "slow_down" });
      if (answer.error === "expired_token") return reply(200, { status: "expired" });
      if (answer.error === "access_denied") return reply(200, { status: "denied" });
      if (!answer.access_token) return fail(502, "GitHub didn't answer as expected.");
      const profile = await github.user(answer.access_token);
      return reply(200, { status: "signed-in", ...signIn(profile) });
    },
    "GET /api/account": ({ session }) => reply(200, { login: session.login, avatarUrl: session.avatarUrl, admin: isAdmin(session) }),
    "POST /api/auth/sign-out": ({ session }) => {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(session.token));
      return reply(200, {});
    },
    // Everything about the account goes: sessions, synced settings, published extensions.
    "DELETE /api/account": ({ session }) => {
      db.prepare("DELETE FROM users WHERE id = ?").run(session.userId);
      return reply(200, {});
    },

    "GET /api/settings": ({ session }) => {
      const row = db.prepare("SELECT data, updated_at FROM settings WHERE user_id = ?").get(session.userId);
      return reply(200, row ? { settings: JSON.parse(row.data), savedAt: row.updated_at } : { settings: null, savedAt: 0 });
    },
    "PUT /api/settings": ({ session, body }) => {
      const settings = body?.settings;
      const savedAt = body?.savedAt;
      if (typeof settings !== "object" || settings === null || Array.isArray(settings) || typeof savedAt !== "number") return fail(400, "These aren't settings.");
      const data = JSON.stringify(settings);
      if (data.length > MAX_SETTINGS) return fail(413, "These settings are too large to sync.");
      db.prepare("INSERT INTO settings (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
        .run(session.userId, data, savedAt);
      return reply(200, { savedAt });
    },

    // Usage counts, for those who said yes. Each field adds one to its day's count; nothing
    // ties two reports together or to anyone.
    "POST /api/usage": ({ body, ip }) => {
      if (!usageLimit(ip)) return reply(202, {});
      const day = new Date(now()).toISOString().slice(0, 10);
      const add = db.prepare("INSERT INTO usage (day, metric, value, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, metric, value) DO UPDATE SET count = count + 1");
      for (const [field, pattern] of Object.entries(USAGE_FIELDS)) {
        const value = body?.[field];
        if (typeof value === "string" && pattern.test(value)) add.run(day, field, value);
      }
      const features = Array.isArray(body?.features) ? body.features.slice(0, 40) : [];
      for (const feature of new Set(features)) if (typeof feature === "string" && FEATURE.test(feature)) add.run(day, "feature", feature);
      add.run(day, "reports", "all");
      return reply(202, {});
    },
    "GET /api/admin/usage": ({ session, query }) => {
      if (!isAdmin(session)) return fail(403, "Only the people who run Shelduck see this.");
      const days = Math.min(90, Math.max(1, Number(query.get("days")) || 30));
      const since = new Date(now() - days * DAY).toISOString().slice(0, 10);
      const rows = db.prepare("SELECT metric, value, SUM(count) AS count FROM usage WHERE day >= ? AND metric != 'reports' GROUP BY metric, value ORDER BY metric, count DESC").all(since);
      // One report a day per computer that said yes: the count of a day is how many were used.
      const daily = db.prepare("SELECT day, count FROM usage WHERE day >= ? AND metric = 'reports' ORDER BY day").all(since);
      return reply(200, { days, rows, daily });
    },

    "GET /api/extensions": ({ query }) => {
      const words = (query.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
      const rows = db.prepare("SELECT e.*, u.login FROM extensions e JOIN users u ON u.id = e.owner_id ORDER BY e.installs DESC, e.updated_at DESC LIMIT 500").all();
      const found = rows.filter((row) => words.every((word) => `${row.id} ${row.name} ${row.description} ${row.login}`.toLowerCase().includes(word)));
      return reply(200, { extensions: found.slice(0, 100).map(listing) });
    },
    "POST /api/extensions": ({ session, body }) => {
      if (!publishLimit(`publish:${session.userId}`)) return fail(429, "That's a lot of publishing for one day. Try again tomorrow.");
      const checked = checkPackage(body?.package);
      if (typeof checked === "string") return fail(400, checked);
      const { manifest, text } = checked;
      const existing = db.prepare("SELECT owner_id, latest FROM extensions WHERE id = ?").get(manifest.id);
      if (existing && existing.owner_id !== session.userId) return fail(409, `“${manifest.id}” belongs to someone else. Pick another id.`);
      if (existing && compareVersions(manifest.version, existing.latest) <= 0) return fail(409, `Version ${manifest.version} isn't newer than ${existing.latest}.`);
      const kinds = JSON.stringify(Object.keys(manifest.contributes ?? {}).concat(manifest.plugin ? ["plugin"] : []));
      const permissions = JSON.stringify(manifest.plugin?.permissions ?? []);
      db.prepare(`INSERT INTO extensions (id, owner_id, name, description, latest, kinds, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, latest = excluded.latest, kinds = excluded.kinds, permissions = excluded.permissions, updated_at = excluded.updated_at`)
        .run(manifest.id, session.userId, manifest.name, manifest.description, manifest.version, kinds, permissions, now(), now());
      db.prepare("INSERT INTO versions (extension_id, version, package, created_at) VALUES (?, ?, ?, ?)").run(manifest.id, manifest.version, text, now());
      return reply(201, { id: manifest.id, version: manifest.version });
    },
    "GET /api/extensions/:id": ({ id }) => {
      const row = db.prepare("SELECT e.*, u.login FROM extensions e JOIN users u ON u.id = e.owner_id WHERE e.id = ?").get(id);
      if (!row) return fail(404, "No extension by that id.");
      const versions = db.prepare("SELECT version, created_at FROM versions WHERE extension_id = ? ORDER BY created_at DESC").all(id);
      return reply(200, { ...listing(row), versions: versions.map((version) => ({ version: version.version, publishedAt: version.created_at })) });
    },
    "GET /api/extensions/:id/package": ({ id, query }) => {
      const wanted = query.get("version");
      const row = wanted
        ? db.prepare("SELECT package FROM versions WHERE extension_id = ? AND version = ?").get(id, wanted)
        : db.prepare("SELECT v.package FROM versions v JOIN extensions e ON e.id = v.extension_id AND e.latest = v.version WHERE e.id = ?").get(id);
      if (!row) return fail(404, "No such version.");
      db.prepare("UPDATE extensions SET installs = installs + 1 WHERE id = ?").run(id);
      return reply(200, { package: JSON.parse(row.package) });
    },
    "POST /api/extensions/:id/report": ({ id, body, ip }) => {
      if (!reportLimit(ip)) return fail(429, "Too many reports. Wait a little.");
      const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
      if (!reason) return fail(400, "Say what's wrong with it.");
      if (!db.prepare("SELECT 1 FROM extensions WHERE id = ?").get(id)) return fail(404, "No extension by that id.");
      db.prepare("INSERT INTO reports (extension_id, reason, created_at) VALUES (?, ?, ?)").run(id, reason, now());
      db.prepare("UPDATE extensions SET reports = reports + 1 WHERE id = ?").run(id);
      return reply(201, {});
    },
    "DELETE /api/extensions/:id": ({ id, session }) => {
      const row = db.prepare("SELECT owner_id FROM extensions WHERE id = ?").get(id);
      if (!row) return fail(404, "No extension by that id.");
      if (row.owner_id !== session.userId && !isAdmin(session)) return fail(403, "Only its author can remove it.");
      db.prepare("DELETE FROM extensions WHERE id = ?").run(id);
      return reply(200, {});
    },
    "GET /api/admin/reports": ({ session }) => {
      if (!isAdmin(session)) return fail(403, "Only the people who run Shelduck see this.");
      return reply(200, { reports: db.prepare("SELECT r.id AS report, r.extension_id AS id, e.name, r.reason, r.created_at AS at FROM reports r JOIN extensions e ON e.id = r.extension_id ORDER BY r.created_at DESC LIMIT 200").all() });
    },
    "DELETE /api/admin/reports/:report": ({ session, report }) => {
      if (!isAdmin(session)) return fail(403, "Only the people who run Shelduck see this.");
      db.prepare("DELETE FROM reports WHERE id = ?").run(report);
      return reply(200, {});
    },
  };

  const PUBLIC = new Set(["POST /api/auth/device", "POST /api/auth/poll", "POST /api/usage", "GET /api/extensions", "GET /api/extensions/:id", "GET /api/extensions/:id/package", "POST /api/extensions/:id/report"]);

  return async function handle(request) {
    const match = /^\/api\/extensions\/([a-z0-9][a-z0-9-]{1,39})(\/package|\/report)?$/.exec(request.path);
    const reportMatch = /^\/api\/admin\/reports\/(\d{1,12})$/.exec(request.path);
    const route = match ? `${request.method} /api/extensions/:id${match[2] ?? ""}` : reportMatch ? `${request.method} /api/admin/reports/:report` : `${request.method} ${request.path}`;
    const run = routes[route];
    if (!run) return fail(404, "Nothing here.");
    const session = sessionFor(request.headers);
    if (!PUBLIC.has(route) && !session) return fail(401, "Sign in first.");
    try {
      return await run({ ...request, session, id: match?.[1], report: reportMatch ? Number(reportMatch[1]) : undefined });
    } catch (error) {
      console.error(route, error);
      return fail(500, "Something went wrong on the server.");
    }
  };
}
