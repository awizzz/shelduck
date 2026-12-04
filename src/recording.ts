/**
 * Recording a pane as an asciinema file, and playing one back. A recording (asciicast v2)
 * is a JSON header line, then one JSON line per event: `[seconds, "o", output]` for what
 * the program printed, `[seconds, "r", "COLSxROWS"]` when the pane changed size.
 */
import { t } from "./i18n";

export interface CastEvent {
  /** Seconds from the start. */
  time: number;
  type: "o" | "r";
  data: string;
}

export interface Cast {
  width: number;
  height: number;
  title?: string;
  /** Pauses longer than this many seconds are shortened to it when played. */
  idleTimeLimit?: number;
  events: CastEvent[];
}

const FLUSH_MS = 1000;
const MAX_SIZE = 1000;
/** Played pauses are shortened to this when the file doesn't say. */
const DEFAULT_IDLE_LIMIT = 2;

const seconds = (milliseconds: number) => Math.round(milliseconds * 1000) / 1_000_000;

export interface Recorder {
  output: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** Writes what's left and stops. */
  stop: () => void;
}

interface RecordingStart {
  cols: number;
  rows: number;
  title: string;
  /** What the pane shows when the recording starts, so it plays from there. */
  screen: string;
  now?: () => number;
}

/** Starts recording a pane. The lines of the file go to `append`, about once a second. */
export function startRecorder({ cols, rows, title, screen, now = Date.now }: RecordingStart, append: (text: string) => void): Recorder {
  const started = now();
  let pending = `${JSON.stringify({ version: 2, width: cols, height: rows, timestamp: Math.floor(started / 1000), title, env: { TERM: "xterm-256color" } })}\n`;
  const event = (type: CastEvent["type"], data: string) => {
    pending += `${JSON.stringify([seconds(now() - started), type, data])}\n`;
  };
  if (screen) event("o", screen);
  const flush = () => {
    if (!pending) return;
    const text = pending;
    pending = "";
    append(text);
  };
  flush();
  const timer = setInterval(flush, FLUSH_MS);
  return {
    output: (data) => event("o", data),
    resize: (width, height) => event("r", `${width}x${height}`),
    stop: () => {
      clearInterval(timer);
      flush();
    },
  };
}

const size = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_SIZE ? value : undefined;

const NOT_A_RECORDING = "This file isn't an asciinema recording.";

/** Reads asciicast versions 1, 2 and 3. Events it doesn't play (input, markers) are left out. */
export function parseCast(text: string): Cast {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(lines[0] ?? "");
  } catch {
    throw new Error(t(NOT_A_RECORDING));
  }
  if (typeof header !== "object" || header === null) throw new Error(t(NOT_A_RECORDING));
  const events: CastEvent[] = [];
  const term = typeof header.term === "object" && header.term !== null ? header.term as Record<string, unknown> : {};
  const width = size(header.version === 3 ? term.cols : header.width);
  const height = size(header.version === 3 ? term.rows : header.height);
  if (!width || !height) throw new Error(t(NOT_A_RECORDING));

  if (header.version === 1) {
    // One JSON document: delays between chunks in `stdout`.
    let time = 0;
    for (const entry of Array.isArray(header.stdout) ? header.stdout : []) {
      if (!Array.isArray(entry) || typeof entry[0] !== "number" || typeof entry[1] !== "string") continue;
      time += Math.max(0, entry[0]);
      events.push({ time, type: "o", data: entry[1] });
    }
  } else if (header.version === 2 || header.version === 3) {
    // Version 2 counts from the start, version 3 from the event before.
    let time = 0;
    for (const line of lines.slice(1)) {
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(entry) || typeof entry[0] !== "number" || typeof entry[2] !== "string") continue;
      time = header.version === 3 ? time + Math.max(0, entry[0]) : Math.max(time, entry[0]);
      if (entry[1] === "o" || entry[1] === "r") events.push({ time, type: entry[1], data: entry[2] });
    }
  } else {
    throw new Error(t(NOT_A_RECORDING));
  }

  const limit = typeof header.idle_time_limit === "number" && header.idle_time_limit > 0 ? header.idle_time_limit : undefined;
  return { width, height, title: typeof header.title === "string" ? header.title : undefined, idleTimeLimit: limit, events };
}

/** "COLSxROWS" from a resize event, or undefined. */
export function parseSize(data: string): { cols: number; rows: number } | undefined {
  const match = /^(\d+)x(\d+)$/.exec(data);
  const cols = size(Number(match?.[1]));
  const rows = size(Number(match?.[2]));
  return cols && rows ? { cols, rows } : undefined;
}

/** The events on the timeline they play on: pauses longer than the limit are shortened. */
export function playTimes(cast: Cast): number[] {
  const limit = cast.idleTimeLimit ?? DEFAULT_IDLE_LIMIT;
  let previous = 0;
  let time = 0;
  return cast.events.map((event) => {
    time += Math.min(event.time - previous, limit);
    previous = event.time;
    return time;
  });
}

export interface PlayerState {
  playing: boolean;
  /** Seconds played, on the shortened timeline. */
  time: number;
  duration: number;
  speed: number;
}

export interface Screen {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  reset: () => void;
}

export interface Player {
  toggle: () => void;
  restart: () => void;
  setSpeed: (speed: number) => void;
  dispose: () => void;
}

interface Clock {
  now: () => number;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

const realClock: Clock = {
  now: () => performance.now(),
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  clearTimeout: (timer) => window.clearTimeout(timer as number),
};

/** How often the time shown moves while nothing is printed. */
const TICK_MS = 250;

/** Plays `cast` on `screen` from the start, and tells `onState` where it is. */
export function play(cast: Cast, screen: Screen, onState: (state: PlayerState) => void, clock: Clock = realClock): Player {
  const times = playTimes(cast);
  const duration = times.at(-1) ?? 0;
  let index = 0;
  let offset = 0;
  let startedAt = 0;
  let speed = 1;
  let playing = false;
  let timer: unknown;

  const position = () => playing ? Math.min(duration, offset + (clock.now() - startedAt) * speed / 1000) : offset;
  const report = () => onState({ playing, time: position(), duration, speed });

  const tick = () => {
    const time = position();
    let output = "";
    while (index < cast.events.length && times[index]! <= time) {
      const event = cast.events[index++]!;
      if (event.type === "o") {
        output += event.data;
        continue;
      }
      const next = parseSize(event.data);
      if (!next) continue;
      if (output) screen.write(output);
      output = "";
      screen.resize(next.cols, next.rows);
    }
    if (output) screen.write(output);
    if (index >= cast.events.length) {
      offset = duration;
      playing = false;
      report();
      return;
    }
    report();
    const wait = (times[index]! - time) * 1000 / speed;
    timer = clock.setTimeout(tick, Math.max(0, Math.min(TICK_MS, wait)));
  };

  const start = () => {
    startedAt = clock.now();
    playing = true;
    tick();
  };
  const stop = () => {
    offset = position();
    playing = false;
    clock.clearTimeout(timer);
  };
  const restart = () => {
    stop();
    screen.reset();
    screen.resize(cast.width, cast.height);
    index = 0;
    offset = 0;
    start();
  };

  restart();
  return {
    toggle: () => {
      if (playing) {
        stop();
        report();
      } else if (index >= cast.events.length) {
        restart();
      } else {
        start();
      }
    },
    restart,
    setSpeed: (next) => {
      const was = playing;
      stop();
      speed = next;
      if (was) start();
      else report();
    },
    dispose: stop,
  };
}
