import { t } from "./i18n";

/**
 * One history of the commands run in every pane, whatever the shell: newest first, each
 * command once. It lives in local storage, so every window adds to the same list.
 */
export interface HistoryEntry {
  command: string;
  /** When it last ran, in milliseconds. Absent for commands read from a shell's own history file. */
  at?: number;
  /** The folder it ran in. */
  cwd?: string;
  /** The profile or shell it ran in. */
  shell?: string;
  /** Its exit code, when the shell said. */
  code?: number | null;
}

const STORAGE_KEY = "shelduck.history.v1";
const MAX_ENTRIES = 3_000;
const MAX_COMMAND = 2_000;

export const isHistoryKey = (key: string) => key === STORAGE_KEY;

const isEntry = (value: unknown): value is HistoryEntry => {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.command === "string" && entry.command.length > 0 && entry.command.length <= MAX_COMMAND;
};

export function loadHistory(): HistoryEntry[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isEntry).slice(0, MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

function save(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // A full storage loses the newest command, never the shell.
  }
}

/**
 * `entries` with `entry` on top, and its earlier runs gone. A command typed with a space
 * in front stays out, as bash and zsh leave it out of theirs.
 */
export function withCommand(entries: readonly HistoryEntry[], entry: HistoryEntry): readonly HistoryEntry[] {
  const command = entry.command.trimEnd();
  if (!command.trim() || command.startsWith(" ") || command.length > MAX_COMMAND) return entries;
  return [{ ...entry, command }, ...entries.filter((each) => each.command !== command)].slice(0, MAX_ENTRIES);
}

export function rememberCommand(entry: HistoryEntry): void {
  const entries = loadHistory();
  const next = withCommand(entries, entry);
  if (next !== entries) save([...next]);
}

export function clearHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** The commands run here, then the ones from the shells' own history files that aren't among them. */
export function withShellHistory(entries: readonly HistoryEntry[], fromShells: readonly HistoryEntry[]): HistoryEntry[] {
  const seen = new Set(entries.map((entry) => entry.command));
  const added: HistoryEntry[] = [];
  for (const entry of fromShells) {
    if (seen.has(entry.command)) continue;
    seen.add(entry.command);
    added.push(entry);
  }
  return [...entries, ...added];
}

const DAY = 24 * 60 * 60 * 1000;

/** The heading a command is listed under. */
export function historyGroup(entry: HistoryEntry, now = Date.now()): string {
  if (entry.at === undefined) return entry.shell ? t("From {shell}'s history", { shell: entry.shell }) : t("From your shells' history");
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime();
  if (entry.at >= start) return t("Today");
  if (entry.at >= start - DAY) return t("Yesterday");
  if (entry.at >= start - 6 * DAY) return t("This week");
  return t("Earlier");
}
