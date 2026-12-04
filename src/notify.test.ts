import { describe, expect, it } from "vitest";
import { commandMarkdown, finishedMessage, formatDuration, formatElapsed, spokenDuration, spokenMessage } from "./notify";

describe("notifications", () => {
  it("formats durations", () => {
    expect(formatDuration(4.4)).toBe("4 s");
    expect(formatDuration(125)).toBe("2 min 5 s");
    expect(formatDuration(120)).toBe("2 min");
    expect(formatDuration(3_780)).toBe("1 h 3 min");
  });

  it("says whether the command failed", () => {
    expect(finishedMessage({ command: "cargo build", code: 0, seconds: 42 }, "app")).toEqual({ title: "cargo build finished", body: "42 s · app" });
    expect(finishedMessage({ command: "npm test", code: 1, seconds: 61 }, "web")).toEqual({ title: "npm test failed", body: "1 min 1 s · web · exit code 1" });
    expect(finishedMessage({ command: "", code: null, seconds: 10 }, "x").title).toBe("Command finished");
  });
});

describe("command blocks", () => {
  it("say how long a command took", () => {
    expect(formatElapsed(0.0004)).toBe("1 ms");
    expect(formatElapsed(0.25)).toBe("250 ms");
    expect(formatElapsed(75)).toBe("1 min 15 s");
  });

  it("copy as Markdown, fenced past the output's own backticks", () => {
    expect(commandMarkdown("git status", "On branch main\n\n")).toBe("```console\n$ git status\nOn branch main\n```\n");
    expect(commandMarkdown("cat README.md", "```sh\nls\n```")).toBe("````console\n$ cat README.md\n```sh\nls\n```\n````\n");
  });
});

describe("spokenMessage", () => {
  const finished = (seconds: number, code: number | null, line = "npm test") => ({ command: "npm", line, code, seconds });

  it("says when a long command ends, or any command fails", () => {
    expect(spokenMessage(finished(1, 0), "Logs")).toBeNull();
    expect(spokenMessage(finished(65, 0), "Logs")).toBe("npm test finished in 1 minute 5 seconds, in Logs.");
    expect(spokenMessage(finished(0.2, 2), "Logs")).toBe("npm test failed, exit code 2, in Logs.");
    expect(spokenMessage({ command: "make", code: null, seconds: 4 }, "Build")).toBe("make finished in 4 seconds, in Build.");
  });

  it("reads durations out", () => {
    expect(spokenDuration(3)).toBe("3 seconds");
    expect(spokenDuration(3600 + 120 + 9)).toBe("1 hour 2 minutes");
    expect(spokenDuration(0.4)).toBe("0 seconds");
  });
});
