import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCast, parseSize, play, playTimes, startRecorder, type Cast, type PlayerState } from "./recording";

describe("startRecorder", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes an asciicast v2 file that reads back", () => {
    let clock = 1_764_000_000_000;
    let file = "";
    const recorder = startRecorder({ cols: 80, rows: 24, title: "build", screen: "$ ", now: () => clock }, (text) => { file += text; });
    clock += 1500;
    recorder.output("make\r\n");
    clock += 250;
    recorder.resize(100, 30);
    vi.advanceTimersByTime(1000);
    clock += 2000;
    recorder.output("done\r\n");
    recorder.stop();

    const [header, ...events] = file.trim().split("\n").map((line) => JSON.parse(line));
    expect(header).toMatchObject({ version: 2, width: 80, height: 24, timestamp: 1_764_000_000, title: "build" });
    expect(events).toEqual([[0, "o", "$ "], [1.5, "o", "make\r\n"], [1.75, "r", "100x30"], [3.75, "o", "done\r\n"]]);
    expect(parseCast(file)).toMatchObject({ width: 80, height: 24, title: "build", events: [{ time: 0 }, { time: 1.5 }, { time: 1.75, type: "r" }, { time: 3.75 }] });
  });

  it("sends nothing after it stops", () => {
    const append = vi.fn();
    const recorder = startRecorder({ cols: 80, rows: 24, title: "", screen: "" }, append);
    recorder.stop();
    const calls = append.mock.calls.length;
    vi.advanceTimersByTime(5000);
    expect(append.mock.calls.length).toBe(calls);
  });
});

describe("parseCast", () => {
  it("reads version 3, whose times count from the event before", () => {
    const cast = parseCast([
      JSON.stringify({ version: 3, term: { cols: 120, rows: 40 }, idle_time_limit: 1 }),
      JSON.stringify([0.5, "o", "a"]),
      JSON.stringify([0.25, "i", "typed"]),
      JSON.stringify([1, "o", "b"]),
    ].join("\n"));
    expect(cast).toMatchObject({ width: 120, height: 40, idleTimeLimit: 1 });
    expect(cast.events).toEqual([{ time: 0.5, type: "o", data: "a" }, { time: 1.75, type: "o", data: "b" }]);
  });

  it("reads version 1", () => {
    const cast = parseCast(JSON.stringify({ version: 1, width: 80, height: 24, stdout: [[0.1, "a"], [0.4, "b"]] }));
    expect(cast.events.map((event) => event.time)).toEqual([0.1, 0.5]);
  });

  it("skips lines it can't read and refuses what isn't a recording", () => {
    expect(parseCast(`${JSON.stringify({ version: 2, width: 80, height: 24 })}\nnot json\n[1, "o", "x"]\n`).events).toHaveLength(1);
    expect(() => parseCast("hello")).toThrow("isn't an asciinema recording");
    expect(() => parseCast(JSON.stringify({ version: 2, width: 0, height: 24 }))).toThrow();
    expect(() => parseCast(JSON.stringify({ version: 9, width: 80, height: 24 }))).toThrow();
  });
});

describe("playing", () => {
  const cast: Cast = {
    width: 80,
    height: 24,
    events: [
      { time: 0.5, type: "o", data: "one " },
      { time: 10, type: "o", data: "two " },
      { time: 10.5, type: "r", data: "100x30" },
      { time: 11, type: "o", data: "three" },
    ],
  };

  it("shortens long pauses", () => {
    expect(playTimes(cast)).toEqual([0.5, 2.5, 3, 3.5]);
    expect(playTimes({ ...cast, idleTimeLimit: 5 })).toEqual([0.5, 5.5, 6, 6.5]);
    expect(parseSize("100x30")).toEqual({ cols: 100, rows: 30 });
    expect(parseSize("big")).toBeUndefined();
  });

  it("plays with the timing, pauses, speeds up and starts again", () => {
    let now = 0;
    const timers: Array<{ at: number; run: () => void }> = [];
    const clock = {
      now: () => now,
      setTimeout: (run: () => void, ms: number) => { const timer = { at: now + ms, run }; timers.push(timer); return timer; },
      clearTimeout: (timer: unknown) => { const index = timers.indexOf(timer as never); if (index >= 0) timers.splice(index, 1); },
    };
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        now = next.at;
        next.run();
      }
      now = end;
    };
    let shown = "";
    const sizes: string[] = [];
    let state: PlayerState | undefined;
    const player = play(cast, { write: (data) => { shown += data; }, resize: (cols, rows) => sizes.push(`${cols}x${rows}`), reset: () => { shown = ""; } }, (next) => { state = next; }, clock);

    advance(600);
    expect(shown).toBe("one ");
    player.toggle();
    advance(5000);
    expect(shown).toBe("one ");
    expect(state?.playing).toBe(false);
    player.toggle();
    player.setSpeed(2);
    advance(1000);
    expect(shown).toBe("one two ");
    expect(sizes).toEqual(["80x24"]);
    advance(1000);
    expect(shown).toBe("one two three");
    expect(sizes).toEqual(["80x24", "100x30"]);
    expect(state).toMatchObject({ playing: false, time: 3.5, duration: 3.5 });
    player.toggle();
    expect(shown).toBe("");
    expect(sizes.at(-1)).toBe("80x24");
    player.dispose();
  });
});
