/*
 * Plugins: an extension's JavaScript, each in a worker of its own. A worker has no page, no
 * storage of the app and no Tauri; the prelude also takes the network, IndexedDB and the
 * like away before the plugin's code runs, and the app's content policy blocks the rest.
 * Everything a plugin does goes through messages that the host checks against the
 * permissions the user agreed to.
 */
import type { InstalledExtension, Permission } from "./extensions";
import { t } from "./i18n";

/** What the plugin sees as `shelduck`, and the locks around it. */
const PRELUDE = `"use strict";
(() => {
  const post = self.postMessage.bind(self);
  const removed = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "BroadcastChannel", "WebTransport", "Request", "Response", "navigator", "Worker", "SharedWorker"];
  for (let scope = self; scope; scope = Object.getPrototypeOf(scope)) {
    for (const name of removed) {
      if (Object.prototype.hasOwnProperty.call(scope, name)) {
        try { delete scope[name]; } catch {}
        try { Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false }); } catch {}
      }
    }
  }
  const commands = new Map();
  const finished = [];
  const waiting = new Map();
  let next = 1;
  const ask = (message) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); post({ ...message, request: id }); });
  self.onmessage = (event) => {
    const message = event.data || {};
    if (message.type === "run") { const run = commands.get(message.id); if (run) Promise.resolve().then(run).catch((error) => post({ type: "log", text: String(error && error.stack || error) })); }
    else if (message.type === "commandFinished") for (const listener of finished) { try { listener(message.command); } catch (error) { post({ type: "log", text: String(error) }); } }
    else if (message.type === "reply") { const resolve = waiting.get(message.request); waiting.delete(message.request); if (resolve) resolve(message.value); }
  };
  self.shelduck = Object.freeze({
    commands: Object.freeze({ register: (id, label, run) => { commands.set(String(id), run); post({ type: "command", id: String(id), label: String(label) }); } }),
    terminal: Object.freeze({
      onCommandFinished: (listener) => { finished.push(listener); post({ type: "subscribe" }); },
      send: (text) => post({ type: "send", text: String(text) }),
    }),
    notify: (title, body = "") => post({ type: "notify", title: String(title), body: String(body) }),
    clipboard: Object.freeze({ write: (text) => post({ type: "clipboard", text: String(text) }) }),
    storage: Object.freeze({ get: (key) => ask({ type: "get", key: String(key) }), set: (key, value) => ask({ type: "set", key: String(key), value }) }),
    log: (...parts) => post({ type: "log", text: parts.map(String).join(" ") }),
  });
})();
`;

/** What the app lets plugins do, set up by its window. */
export interface PluginBridge {
  addCommand: (pluginId: string, id: string, label: string) => void;
  send: (text: string) => void;
  notify: (title: string, body: string) => void;
  copy: (text: string) => void;
  log: (pluginId: string, text: string) => void;
}

const STORAGE_PREFIX = "shelduck.plugin.";
/** A plugin's own storage, at most. */
const MAX_STORAGE = 100 * 1024;
const LIMITS: Record<string, number> = { notify: 10, send: 30, clipboard: 30, log: 60, command: 50 };

function readStorage(pluginId: string): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_PREFIX + pluginId) ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Answers one message from plugin `extension`: what it may do, it does; the rest is refused
 * with a line in its log. Each kind of message is limited per minute. Returns a reply for
 * requests, or undefined.
 */
export function handleMessage(extension: Pick<InstalledExtension, "id" | "permissions">, message: unknown, bridge: PluginBridge, counts: Map<string, { minute: number; count: number }>, now = Date.now()): { request: number; value: unknown } | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, request } = message as { type?: unknown; request?: unknown };
  if (typeof type !== "string") return undefined;
  const allowed = (permission: Permission) => {
    if (extension.permissions.includes(permission)) return true;
    bridge.log(extension.id, t("Needs the {permission} permission, which it didn't ask for.", { permission }));
    return false;
  };
  const limit = LIMITS[type];
  if (limit) {
    const minute = Math.floor(now / 60_000);
    const entry = counts.get(type);
    if (!entry || entry.minute !== minute) counts.set(type, { minute, count: 1 });
    else if (++entry.count > limit) return undefined;
  }
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
  const field = (name: string) => (message as Record<string, unknown>)[name];
  switch (type) {
    case "command": {
      const id = text(field("id"), 64);
      const label = text(field("label"), 80);
      if (id && label) bridge.addCommand(extension.id, id, label);
      return undefined;
    }
    case "subscribe":
      allowed("terminal:read");
      return undefined;
    case "send":
      if (allowed("terminal:write")) bridge.send(text(field("text"), 4000));
      return undefined;
    case "notify":
      if (allowed("notifications")) bridge.notify(text(field("title"), 120), text(field("body"), 300));
      return undefined;
    case "clipboard":
      if (allowed("clipboard")) bridge.copy(text(field("text"), 100_000));
      return undefined;
    case "log":
      bridge.log(extension.id, text(field("text"), 2000));
      return undefined;
    case "get":
    case "set": {
      if (typeof request !== "number") return undefined;
      const key = text(field("key"), 100);
      const stored = readStorage(extension.id);
      if (type === "get") return { request, value: stored[key] ?? null };
      const next = { ...stored, [key]: field("value") };
      const serialized = JSON.stringify(next);
      if (serialized.length > MAX_STORAGE) {
        bridge.log(extension.id, t("Its storage is full (100 KB)."));
        return { request, value: false };
      }
      try {
        localStorage.setItem(STORAGE_PREFIX + extension.id, serialized);
      } catch {
        return { request, value: false };
      }
      return { request, value: true };
    }
    default:
      return undefined;
  }
}

export interface RunningPlugin {
  id: string;
  /** Runs one of the commands it added. */
  run: (commandId: string) => void;
  /** Tells it a command finished, when it may see that. */
  commandFinished: (command: { line: string; code: number | null; seconds: number; folder?: string; shell?: string }) => void;
  stop: () => void;
}

/** Starts the plugin of `extension` in a worker of its own. */
export function startPlugin(extension: InstalledExtension, bridge: PluginBridge): RunningPlugin | null {
  const code = extension.package.plugin?.code;
  if (!code || typeof Worker === "undefined") return null;
  const url = URL.createObjectURL(new Blob([PRELUDE, "\n;\n", code], { type: "text/javascript" }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch (error) {
    bridge.log(extension.id, t("Couldn't start: {error}", { error: String(error) }));
    URL.revokeObjectURL(url);
    return null;
  }
  const counts = new Map<string, { minute: number; count: number }>();
  worker.onmessage = (event) => {
    const reply = handleMessage(extension, event.data, bridge, counts);
    if (reply) worker.postMessage({ type: "reply", ...reply });
  };
  worker.onerror = (event) => {
    event.preventDefault();
    bridge.log(extension.id, event.message || t("It stopped with an error."));
  };
  return {
    id: extension.id,
    run: (commandId) => worker.postMessage({ type: "run", id: commandId }),
    commandFinished: (command) => {
      if (extension.permissions.includes("terminal:read")) worker.postMessage({ type: "commandFinished", command });
    },
    stop: () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    },
  };
}

/** Forgets what a plugin kept, when its extension is uninstalled. */
export function forgetPluginStorage(pluginId: string): void {
  try {
    localStorage.removeItem(STORAGE_PREFIX + pluginId);
  } catch {
    // Nothing to forget.
  }
}
