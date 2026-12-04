import { describe, expect, it } from "vitest";
import { historyGroup, withCommand, withShellHistory, type HistoryEntry } from "./history";

describe("the command history", () => {
  const entries: HistoryEntry[] = [{ command: "git status", at: 2 }, { command: "npm test", at: 1 }];

  it("puts a command on top, once", () => {
    expect(withCommand(entries, { command: "npm test  ", at: 3 }).map((entry) => entry.command)).toEqual(["npm test", "git status"]);
    expect(withCommand(entries, { command: "ls", at: 3 })).toHaveLength(3);
  });

  it("leaves out empty commands and those typed after a space", () => {
    expect(withCommand(entries, { command: "   " })).toBe(entries);
    expect(withCommand(entries, { command: " export TOKEN=secret" })).toBe(entries);
    expect(withCommand(entries, { command: "x".repeat(2_001) })).toBe(entries);
  });

  it("adds what the shells kept that isn't there yet", () => {
    const merged = withShellHistory(entries, [{ command: "git status", shell: "bash" }, { command: "cargo build", shell: "bash" }, { command: "cargo build", shell: "zsh" }]);
    expect(merged.map((entry) => entry.command)).toEqual(["git status", "npm test", "cargo build"]);
  });

  it("groups commands by day", () => {
    const now = new Date(2026, 11, 4, 15).getTime();
    expect(historyGroup({ command: "a", at: new Date(2026, 11, 4, 9).getTime() }, now)).toBe("Today");
    expect(historyGroup({ command: "a", at: new Date(2026, 11, 3, 23).getTime() }, now)).toBe("Yesterday");
    expect(historyGroup({ command: "a", at: new Date(2026, 10, 30).getTime() }, now)).toBe("This week");
    expect(historyGroup({ command: "a", at: new Date(2026, 9, 1).getTime() }, now)).toBe("Earlier");
    expect(historyGroup({ command: "a", shell: "PowerShell" }, now)).toBe("From PowerShell's history");
  });
});
