/*
 * Extensions from Shelduck's registry: themes, saved commands and highlights, and plugins,
 * JavaScript that runs in a worker of its own (plugins.ts). Installed ones are kept in this
 * webview's storage with their whole package. What an extension adds to the settings
 * carries its id, so uninstalling takes exactly that away.
 */
import { sanitizeHighlights } from "./highlights";
import { sanitizeSavedCommands } from "./savedCommands";
import { isCustomTheme } from "./themeImport";
import type { AppearancePreferences } from "./types";

export const PERMISSIONS = ["terminal:read", "terminal:write", "notifications", "clipboard"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** What each permission lets a plugin do, as the install question says it. */
export const permissionLabels: Record<Permission, string> = {
  "terminal:read": "See the commands you run, where, and how they end",
  "terminal:write": "Type into the pane in front, which can run commands",
  notifications: "Show notifications",
  clipboard: "Put text on the clipboard",
};

export interface ExtensionPackage {
  id: string;
  name: string;
  version: string;
  description: string;
  contributes?: { themes?: unknown[]; savedCommands?: unknown[]; highlights?: unknown[] };
  plugin?: { permissions?: string[]; code: string };
}

export interface InstalledExtension {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** A plugin that's turned off doesn't run; what the extension added to the settings stays. */
  enabled: boolean;
  permissions: Permission[];
  package: ExtensionPackage;
}

const STORAGE_KEY = "shelduck.extensions.v1";
const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

export const isExtensionsKey = (key: string) => key === STORAGE_KEY;

/** The package if it has the shape of one, or what's wrong with it. */
export function checkPackage(value: unknown): ExtensionPackage | string {
  if (typeof value !== "object" || value === null) return "This isn't an extension.";
  const extension = value as Partial<ExtensionPackage>;
  if (typeof extension.id !== "string" || !ID.test(extension.id)) return "This extension has no valid id.";
  if (typeof extension.name !== "string" || typeof extension.version !== "string" || typeof extension.description !== "string") return "This extension has no name, version or description.";
  if (extension.plugin !== undefined && (typeof extension.plugin !== "object" || typeof extension.plugin?.code !== "string")) return "This extension's plugin has no code.";
  const permissions = extension.plugin?.permissions ?? [];
  if (!Array.isArray(permissions) || !permissions.every((permission) => (PERMISSIONS as readonly string[]).includes(permission))) return "This extension asks for a permission Shelduck doesn't know.";
  return extension as ExtensionPackage;
}

export function permissionsOf(extension: ExtensionPackage): Permission[] {
  return (extension.plugin?.permissions ?? []).filter((permission): permission is Permission => (PERMISSIONS as readonly string[]).includes(permission));
}

export function loadInstalled(): InstalledExtension[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((item): InstalledExtension[] => {
      const checked = checkPackage((item as Partial<InstalledExtension>)?.package);
      if (typeof checked === "string") return [];
      const entry = item as InstalledExtension;
      return [{ ...entry, id: checked.id, enabled: entry.enabled !== false, permissions: permissionsOf(checked), package: checked }];
    });
  } catch {
    return [];
  }
}

export function saveInstalled(extensions: readonly InstalledExtension[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(extensions));
  } catch {
    // Too large for the storage: the extensions last for this run.
  }
}

const themePrefix = (id: string) => `custom-ext-${id}-`;
const itemPrefix = (id: string) => `ext-${id}-`;

/** The settings without anything extension `id` added. */
export function withoutExtension(preferences: AppearancePreferences, id: string): AppearancePreferences {
  return {
    ...preferences,
    customThemes: preferences.customThemes.filter((theme) => !theme.id.startsWith(themePrefix(id))),
    savedCommands: preferences.savedCommands.filter((saved) => !saved.id.startsWith(itemPrefix(id))),
    highlights: preferences.highlights.filter((highlight) => !highlight.id.startsWith(itemPrefix(id))),
  };
}

/**
 * The settings with what `extension` adds, in place of what an older version added. Each
 * item is checked as the settings check their own; a saved command never gets a shortcut.
 */
export function withExtension(preferences: AppearancePreferences, extension: ExtensionPackage): AppearancePreferences {
  const base = withoutExtension(preferences, extension.id);
  const { themes = [], savedCommands = [], highlights = [] } = extension.contributes ?? {};
  const object = (item: unknown) => (typeof item === "object" && item !== null ? item as Record<string, unknown> : {});
  const addedThemes = themes.map((theme, index) => ({ ...object(theme), id: `${themePrefix(extension.id)}${index}` })).filter(isCustomTheme);
  const addedCommands = sanitizeSavedCommands(savedCommands.map((saved, index) => ({ ...object(saved), id: `${itemPrefix(extension.id)}${index}`, shortcut: undefined })));
  const addedHighlights = sanitizeHighlights(highlights.map((highlight, index) => ({ ...object(highlight), id: `${itemPrefix(extension.id)}${index}` })));
  return {
    ...base,
    customThemes: [...base.customThemes, ...addedThemes],
    savedCommands: [...base.savedCommands, ...addedCommands],
    highlights: [...base.highlights, ...addedHighlights],
  };
}
