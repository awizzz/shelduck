import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkPackage, withExtension, withoutExtension, type ExtensionPackage } from "./extensions";
import { handleMessage, type PluginBridge } from "./plugins";
import { defaultPreferences } from "./preferences";

const nord: ExtensionPackage = {
  id: "nord-plus",
  name: "Nord Plus",
  version: "1.0.0",
  description: "Nord, warmer.",
  contributes: {
    themes: [{ id: "whatever", name: "Nord Plus", scheme: "dark", accent: "#88c0d0", background: "#2e3440", foreground: "#d8dee9", ansi: Array(16).fill("#3b4252") }, { name: "Broken" }],
    savedCommands: [{ name: "Deploy", command: "npm run deploy", shortcut: "Ctrl+D" }],
    highlights: [{ text: "ERROR", color: "red" }],
  },
};

describe("extensions", () => {
  it("adds what an extension brings, checked, and takes exactly that away", () => {
    const own = { ...defaultPreferences, savedCommands: [{ id: "mine", name: "Mine", command: "ls" }] };
    const installed = withExtension(own, nord);
    expect(installed.customThemes.map((theme) => theme.id)).toEqual(["custom-ext-nord-plus-0"]);
    expect(installed.savedCommands.map((saved) => [saved.id, saved.shortcut])).toEqual([["mine", undefined], ["ext-nord-plus-0", undefined]]);
    expect(installed.highlights.map((highlight) => highlight.id)).toEqual(["ext-nord-plus-0"]);
    expect(withExtension(installed, nord).savedCommands).toHaveLength(2);
    expect(withoutExtension(installed, "nord-plus")).toEqual({ ...own, highlights: own.highlights, customThemes: own.customThemes });
  });

  it("refuses what isn't a package", () => {
    expect(checkPackage({ ...nord, id: "../x" })).toMatch(/id/);
    expect(checkPackage({ ...nord, plugin: { code: "x", permissions: ["files"] } })).toMatch(/permission/);
    expect(checkPackage(nord)).toBe(nord);
  });
});

describe("plugins", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  const bridge = (): PluginBridge & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      addCommand: (plugin, id, label) => calls.push(`command ${plugin} ${id} ${label}`),
      send: (text) => calls.push(`send ${text}`),
      notify: (title) => calls.push(`notify ${title}`),
      copy: (text) => calls.push(`copy ${text}`),
      log: (plugin, text) => calls.push(`log ${text}`),
    };
  };

  it("does what a plugin may, and refuses the rest", () => {
    const host = bridge();
    const plugin = { id: "helper", permissions: ["notifications" as const] };
    const counts = new Map();
    handleMessage(plugin, { type: "command", id: "hello", label: "Say hello" }, host, counts);
    handleMessage(plugin, { type: "notify", title: "Hi" }, host, counts);
    handleMessage(plugin, { type: "send", text: "rm -rf ~\r" }, host, counts);
    handleMessage(plugin, { type: "clipboard", text: "x" }, host, counts);
    expect(host.calls).toEqual([
      "command helper hello Say hello",
      "notify Hi",
      "log Needs the terminal:write permission, which it didn't ask for.",
      "log Needs the clipboard permission, which it didn't ask for.",
    ]);
  });

  it("keeps each plugin's storage apart, and small", () => {
    const host = bridge();
    const counts = new Map();
    expect(handleMessage({ id: "a", permissions: [] }, { type: "set", key: "k", value: 1, request: 1 }, host, counts)).toEqual({ request: 1, value: true });
    expect(handleMessage({ id: "b", permissions: [] }, { type: "get", key: "k", request: 2 }, host, counts)).toEqual({ request: 2, value: null });
    expect(handleMessage({ id: "a", permissions: [] }, { type: "get", key: "k", request: 3 }, host, counts)).toEqual({ request: 3, value: 1 });
    expect(handleMessage({ id: "a", permissions: [] }, { type: "set", key: "big", value: "x".repeat(200_000), request: 4 }, host, counts)).toEqual({ request: 4, value: false });
  });

  it("limits how often a plugin can notify", () => {
    const host = bridge();
    const counts = new Map();
    for (let index = 0; index < 15; index++) handleMessage({ id: "loud", permissions: ["notifications"] }, { type: "notify", title: `n${index}` }, host, counts, 60_000);
    expect(host.calls.filter((call) => call.startsWith("notify"))).toHaveLength(10);
  });
});
