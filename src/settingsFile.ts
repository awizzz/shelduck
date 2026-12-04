import { sanitizePreferences } from "./preferences";
import type { AppearancePreferences } from "./types";

/*
 * The settings as a JSON file, for people who would rather edit text: written when a
 * setting changes, read again when the file changes. Keys that are missing keep their
 * value, and a value that doesn't fit is replaced by the one in use, as for any saved
 * settings. While the file has a mistake, the app keeps its settings and leaves the file
 * alone, so nothing typed there is lost.
 */

/** Settings that only make sense set from the window: a file picked there, a stored image. */
const NOT_IN_FILE = ["backgroundImage", "syncFile"] as const satisfies ReadonlyArray<keyof AppearancePreferences>;

export function settingsFileText(preferences: AppearancePreferences): string {
  const shown: Record<string, unknown> = { ...preferences };
  for (const key of NOT_IN_FILE) delete shown[key];
  return `${JSON.stringify(shown, null, 2)}\n`;
}

export type SettingsFileRead = { preferences: AppearancePreferences } | { error: string };

/** The settings once the file's are applied over `current`, or what's wrong with the file. */
export function readSettingsFile(text: string, current: AppearancePreferences): SettingsFileRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { error: lineOf(text, error) };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { error: "The file must hold one JSON object, between { and }." };
  const kept = Object.fromEntries(NOT_IN_FILE.map((key) => [key, current[key]]));
  return { preferences: sanitizePreferences({ ...current, ...parsed, ...kept }) };
}

/** The parser's message, with the line it stopped at when it says where. */
function lineOf(text: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const position = /position (\d+)/.exec(message)?.[1];
  if (position === undefined) return message;
  const line = text.slice(0, Number(position)).split("\n").length;
  return `${message.replace(/ in JSON at position \d+.*$/, "").replace(/ at position \d+.*$/, "")} (line ${line})`;
}

/** Whether the file says something the settings in use don't. */
export function differs(file: AppearancePreferences, current: AppearancePreferences): boolean {
  return settingsFileText(file) !== settingsFileText(current);
}
