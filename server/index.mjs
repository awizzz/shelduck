// Shelduck's service, behind Caddy at https://shelduck.awizz.space/api. Configured by:
//   PORT              where it listens on 127.0.0.1 (8787)
//   DATABASE          the SQLite file (./data/shelduck.db)
//   GITHUB_CLIENT_ID  the OAuth app used to sign in (device flow; no secret needed)
//   ADMINS            GitHub logins that see usage counts and reports, and can remove extensions

import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createService } from "./app.mjs";
import { openDatabase } from "./db.mjs";

const PORT = Number(process.env.PORT ?? 8787);
const DATABASE = process.env.DATABASE ?? new URL("./data/shelduck.db", import.meta.url).pathname;
const CLIENT_ID = process.env.GITHUB_CLIENT_ID ?? "";
const ADMINS = (process.env.ADMINS ?? "").split(",").map((login) => login.trim().toLowerCase()).filter(Boolean);
const MAX_BODY = 2 * 1024 * 1024;
// The app's own pages. The website itself is on the same address and needs no CORS.
const ORIGINS = new Set(["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://127.0.0.1:1420"]);

async function form(url, fields) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(15_000),
  });
  return response.json();
}

const github = CLIENT_ID
  ? {
      start: () => form("https://github.com/login/device/code", { client_id: CLIENT_ID, scope: "" }),
      poll: (deviceCode) => form("https://github.com/login/oauth/access_token", { client_id: CLIENT_ID, device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }),
      user: async (token) => {
        const response = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Shelduck" }, signal: AbortSignal.timeout(15_000) });
        if (!response.ok) throw new Error(`GitHub said ${response.status}`);
        const user = await response.json();
        return { id: user.id, login: user.login, avatarUrl: user.avatar_url ?? "" };
      },
    }
  : null;

mkdirSync(dirname(DATABASE), { recursive: true });
const handle = createService({ db: openDatabase(DATABASE), github, admins: ADMINS });

createServer(async (request, response) => {
  const origin = request.headers.origin;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (origin && ORIGINS.has(origin)) {
    Object.assign(headers, { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE", "Access-Control-Max-Age": "600", Vary: "Origin" });
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, headers).end();
    return;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) {
      response.writeHead(413, headers).end(JSON.stringify({ error: "That's too much at once." }));
      request.destroy();
      return;
    }
    chunks.push(chunk);
  }
  let body = null;
  if (chunks.length) {
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      response.writeHead(400, headers).end(JSON.stringify({ error: "That isn't JSON." }));
      return;
    }
  }
  const url = new URL(request.url ?? "/", "http://localhost");
  // Caddy, on this machine, says who's asking; nobody else is listened to.
  const ip = request.socket.remoteAddress === "127.0.0.1" ? String(request.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || "local" : request.socket.remoteAddress ?? "";
  const { status, json } = await handle({ method: request.method ?? "GET", path: url.pathname.replace(/\/+$/, ""), query: url.searchParams, headers: request.headers, body, ip });
  response.writeHead(status, headers).end(JSON.stringify(json));
}).listen(PORT, "127.0.0.1", () => console.log(`Shelduck's service on 127.0.0.1:${PORT}${github ? "" : " (no GITHUB_CLIENT_ID: signing in is off)"}`));
