import { formerDefaultAccents, normalizeThemeId, resolveTheme, type TerminalTheme } from "./themes";
import { isCustomTheme, MAX_CUSTOM_THEMES } from "./themeImport";
import { defaultQuickShortcut, isGlobalShortcut, usableQuickShortcut } from "./quickShortcut";
import { sanitizeLooks } from "./looks";
import { currentProfileId } from "./profiles";
import { sanitizeSavedCommands } from "./savedCommands";
import { sanitizeHighlights } from "./highlights";
import { download } from "./download";
import { isBackgroundImage, MAX_BACKGROUND_BLUR } from "./background";
import type { AppearancePreferences, KeybindingPreferences } from "./types";

/** xterm.js's own: a path or a URL stays whole. */
export const DEFAULT_WORD_SEPARATORS = " ()[]{}',\"`";

export const defaultKeybindings: KeybindingPreferences = {
  newTab: "Ctrl+Shift+T",
  newAdministratorTab: "",
  closeTab: "Ctrl+Shift+W",
  nextTab: "Ctrl+Tab",
  previousTab: "Ctrl+Shift+Tab",
  splitVertical: "Ctrl+Shift+D",
  splitHorizontal: "Ctrl+Shift+E",
  closePane: "Ctrl+Shift+Q",
  find: "Ctrl+Shift+F",
  commandPalette: "Ctrl+Shift+P",
  settings: "Ctrl+,",
  zoomIn: "Ctrl+=",
  zoomOut: "Ctrl+-",
  zoomReset: "Ctrl+0",
  toggleBroadcast: "Ctrl+Shift+B",
  previousCommand: "Ctrl+ArrowUp",
  togglePaneZoom: "Ctrl+Shift+Z",
  markMode: "Ctrl+Shift+M",
  toggleBroadcastAll: "",
  reopenTab: "Ctrl+Shift+Alt+T",
  findEverywhere: "Ctrl+Shift+Alt+F",
  switchTab: "Ctrl+Shift+Space",
  nextCommand: "Ctrl+ArrowDown",
  renameTab: "F2",
  moveTabLeft: "Ctrl+Shift+PageUp",
  moveTabRight: "Ctrl+Shift+PageDown",
  searchHistory: "Ctrl+Shift+H",
};

export const keybindingLabels: Record<keyof KeybindingPreferences, string> = {
  newTab: "New tab",
  newAdministratorTab: "New tab as administrator",
  closeTab: "Close tab",
  nextTab: "Next tab",
  previousTab: "Previous tab",
  splitVertical: "Split right",
  splitHorizontal: "Split down",
  closePane: "Close pane",
  find: "Find",
  commandPalette: "Command palette",
  settings: "Settings",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Reset zoom",
  toggleBroadcast: "Type in every pane",
  previousCommand: "Previous command",
  togglePaneZoom: "Zoom pane",
  markMode: "Mark mode (select with the keyboard)",
  toggleBroadcastAll: "Type in every tab",
  reopenTab: "Reopen closed tab",
  findEverywhere: "Find in every tab",
  switchTab: "Switch to a tab",
  nextCommand: "Next command",
  renameTab: "Rename tab",
  moveTabLeft: "Move tab left",
  moveTabRight: "Move tab right",
  searchHistory: "Search command history",
};

/** What the terminal was set in before it shipped a typeface of its own. */
const FORMER_DEFAULT_FONT_FAMILY = '"Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", "Ubuntu Mono", "DejaVu Sans Mono", "Noto Sans Mono", "Liberation Mono", monospace';

/** The bundled typeface, then Windows' fonts and the ones Linux desktops ship for what it lacks. */
export const defaultFontFamily = `"IBM Plex Mono", ${FORMER_DEFAULT_FONT_FAMILY}`;

export const defaultPreferences: AppearancePreferences = {
  accent: "#9a4a22",
  themeId: "shelduck",
  fontFamily: defaultFontFamily,
  fontSize: 14,
  lineHeight: 1.2,
  cursorStyle: "bar",
  cursorBlink: true,
  terminalPadding: 12,
  terminalOpacity: 1,
  backgroundMode: "mica",
  backgroundImageOpacity: 0.28,
  backgroundImageBlur: 0,
  backgroundImageFit: "fill",
  animationLevel: "full",
  language: "auto",
  tabDensity: "comfortable",
  tabPosition: "top",
  defaultProfileId: "",
  startingFolder: "home",
  workingDirectory: "",
  openInCurrentFolder: true,
  shellIntegration: true,
  restoreSession: true,
  keepHistory: true,
  cloudSync: false,
  usageReports: "ask",
  announceCommands: true,
  restoreScreens: true,
  reconnectSsh: true,
  explorerMenu: null,
  pathCommand: null,
  windowsTerminalProfile: null,
  copyOnSelect: false,
  wordSeparators: DEFAULT_WORD_SEPARATORS,
  fileOpener: "auto",
  fileOpenerCommand: "",
  searchCaseSensitive: false,
  searchWholeWord: false,
  searchRegex: false,
  customThemes: [],
  confirmMultilinePaste: true,
  confirmCloseMultipleTabs: true,
  scrollback: 10_000,
  gpuAcceleration: true,
  paneTitles: false,
  notifyLongCommands: true,
  longCommandSeconds: 10,
  checkForUpdates: true,
  quickTerminal: false,
  quickTerminalShortcut: defaultQuickShortcut,
  quickTerminalHeight: 0.5,
  quickTerminalHideOnBlur: true,
  quickTerminalKeepRunning: true,
  profileLooks: {},
  followSystemTheme: false,
  darkThemeId: "shelduck-night",
  lightThemeId: "shelduck",
  markAdministratorWindows: true,
  terminalImages: true,
  clipboardWrite: true,
  fontLigatures: true,
  savedCommands: [],
  highlights: [],
  screenReaderMode: false,
  followContrastThemes: true,
  syncFile: "",
  commandBlocks: true,
  startupWorkspace: "",
  keybindings: defaultKeybindings,
};

const STORAGE_KEY = "shelduck.preferences.v4";
const LEGACY_STORAGE_KEYS = ["shelduck.preferences.v3", "shelduck.preferences.v2"];

/** Whether a local storage key holds the settings, for windows that follow each other's changes. */
export const isPreferencesKey = (key: string) => key === STORAGE_KEY;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const numberIn = (value: unknown, fallback: number, min: number, max: number) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const stringFrom = (value: unknown, fallback: string, max = 240) => typeof value === "string" && value.length <= max ? value : fallback;
const booleanFrom = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.includes(value as T) ? value as T : fallback;

const themeKeys = [
  "accent",
  "themeId",
  "fontFamily",
  "fontSize",
  "lineHeight",
  "cursorStyle",
  "cursorBlink",
  "terminalPadding",
  "terminalOpacity",
  "backgroundMode",
  "backgroundImageOpacity",
  "backgroundImageBlur",
  "backgroundImageFit",
  "animationLevel",
  "tabDensity",
] as const satisfies ReadonlyArray<keyof AppearancePreferences>;

type ThemePreferences = Pick<AppearancePreferences, typeof themeKeys[number]>;

function pickThemePreferences(preferences: AppearancePreferences): ThemePreferences {
  return Object.fromEntries(themeKeys.map((key) => [key, preferences[key]])) as ThemePreferences;
}

export function sanitizePreferences(value: unknown): AppearancePreferences {
  if (!isRecord(value)) return { ...defaultPreferences, keybindings: { ...defaultKeybindings } };
  const bindings = isRecord(value.keybindings) ? value.keybindings : {};
  const keybindings = Object.fromEntries(
    Object.entries(defaultKeybindings).map(([key, fallback]) => [key, stringFrom(bindings[key], fallback, 48)]),
  ) as unknown as KeybindingPreferences;
  // Each one checked: they come back from storage or a theme file.
  const customThemes: TerminalTheme[] = Array.isArray(value.customThemes)
    ? value.customThemes.filter(isCustomTheme).slice(-MAX_CUSTOM_THEMES)
    : [];
  const themeId = normalizeThemeId(value.themeId, customThemes) ?? defaultPreferences.themeId;
  // Settings left on the former default theme, accent or font move to today's; anything
  // picked by hand stays.
  const formerAccent = typeof value.themeId === "string" ? formerDefaultAccents[value.themeId] : undefined;
  const untouchedAccent = formerAccent !== undefined && typeof value.accent === "string" && value.accent.toLowerCase() === formerAccent;
  const fontFamily = stringFrom(value.fontFamily, defaultPreferences.fontFamily, 240).trim();
  return {
    accent: untouchedAccent ? resolveTheme(themeId, customThemes).accent : isHex(value.accent) ? value.accent : defaultPreferences.accent,
    themeId,
    customThemes,
    fontFamily: fontFamily && fontFamily !== FORMER_DEFAULT_FONT_FAMILY ? fontFamily : defaultFontFamily,
    fontSize: numberIn(value.fontSize, defaultPreferences.fontSize, 8, 32),
    lineHeight: numberIn(value.lineHeight, defaultPreferences.lineHeight, 1, 2),
    cursorStyle: oneOf(value.cursorStyle, ["block", "bar", "underline"], defaultPreferences.cursorStyle),
    cursorBlink: booleanFrom(value.cursorBlink, defaultPreferences.cursorBlink),
    terminalPadding: numberIn(value.terminalPadding, defaultPreferences.terminalPadding, 0, 40),
    terminalOpacity: numberIn(value.terminalOpacity, defaultPreferences.terminalOpacity, 0.6, 1),
    backgroundMode: oneOf(value.backgroundMode, ["mica", "solid", "image"], defaultPreferences.backgroundMode),
    backgroundImage: isBackgroundImage(value.backgroundImage) ? value.backgroundImage : undefined,
    backgroundImageOpacity: numberIn(value.backgroundImageOpacity, defaultPreferences.backgroundImageOpacity, 0.05, 1),
    backgroundImageBlur: Math.round(numberIn(value.backgroundImageBlur, defaultPreferences.backgroundImageBlur, 0, MAX_BACKGROUND_BLUR)),
    backgroundImageFit: oneOf(value.backgroundImageFit, ["fill", "fit", "center", "tile"], defaultPreferences.backgroundImageFit),
    animationLevel: oneOf(value.animationLevel, ["full", "reduced", "off"], defaultPreferences.animationLevel),
    language: oneOf(value.language, ["auto", "en", "fr"], defaultPreferences.language),
    tabDensity: oneOf(value.tabDensity, ["comfortable", "compact"], defaultPreferences.tabDensity),
    tabPosition: oneOf(value.tabPosition, ["top", "side"], defaultPreferences.tabPosition),
    defaultProfileId: currentProfileId(stringFrom(value.defaultProfileId, defaultPreferences.defaultProfileId, 80)),
    // Before 1.2 a typed folder was the only choice; keep it for people who set one.
    startingFolder: oneOf(value.startingFolder, ["home", "desktop", "documents", "custom"], typeof value.workingDirectory === "string" && value.workingDirectory.trim() ? "custom" : defaultPreferences.startingFolder),
    workingDirectory: stringFrom(value.workingDirectory, defaultPreferences.workingDirectory, 1024),
    openInCurrentFolder: booleanFrom(value.openInCurrentFolder, defaultPreferences.openInCurrentFolder),
    explorerMenu: typeof value.explorerMenu === "boolean" ? value.explorerMenu : null,
    pathCommand: typeof value.pathCommand === "boolean" ? value.pathCommand : null,
    windowsTerminalProfile: typeof value.windowsTerminalProfile === "boolean" ? value.windowsTerminalProfile : null,
    shellIntegration: booleanFrom(value.shellIntegration, defaultPreferences.shellIntegration),
    restoreSession: booleanFrom(value.restoreSession, defaultPreferences.restoreSession),
    keepHistory: booleanFrom(value.keepHistory, defaultPreferences.keepHistory),
    cloudSync: booleanFrom(value.cloudSync, defaultPreferences.cloudSync),
    usageReports: oneOf(value.usageReports, ["ask", "yes", "no"], defaultPreferences.usageReports),
    announceCommands: booleanFrom(value.announceCommands, defaultPreferences.announceCommands),
    restoreScreens: booleanFrom(value.restoreScreens, defaultPreferences.restoreScreens),
    reconnectSsh: booleanFrom(value.reconnectSsh, defaultPreferences.reconnectSsh),
    copyOnSelect: booleanFrom(value.copyOnSelect, defaultPreferences.copyOnSelect),
    wordSeparators: typeof value.wordSeparators === "string" && value.wordSeparators.length <= 64 ? value.wordSeparators : DEFAULT_WORD_SEPARATORS,
    fileOpener: oneOf(value.fileOpener, ["auto", "vscode", "cursor", "default", "custom"], defaultPreferences.fileOpener),
    fileOpenerCommand: stringFrom(value.fileOpenerCommand, defaultPreferences.fileOpenerCommand, 400),
    searchCaseSensitive: booleanFrom(value.searchCaseSensitive, defaultPreferences.searchCaseSensitive),
    searchWholeWord: booleanFrom(value.searchWholeWord, defaultPreferences.searchWholeWord),
    searchRegex: booleanFrom(value.searchRegex, defaultPreferences.searchRegex),
    confirmMultilinePaste: booleanFrom(value.confirmMultilinePaste, defaultPreferences.confirmMultilinePaste),
    confirmCloseMultipleTabs: booleanFrom(value.confirmCloseMultipleTabs, defaultPreferences.confirmCloseMultipleTabs),
    scrollback: Math.round(numberIn(value.scrollback, defaultPreferences.scrollback, 1_000, 100_000)),
    gpuAcceleration: booleanFrom(value.gpuAcceleration, defaultPreferences.gpuAcceleration),
    paneTitles: booleanFrom(value.paneTitles, defaultPreferences.paneTitles),
    notifyLongCommands: booleanFrom(value.notifyLongCommands, defaultPreferences.notifyLongCommands),
    longCommandSeconds: Math.round(numberIn(value.longCommandSeconds, defaultPreferences.longCommandSeconds, 3, 3_600)),
    checkForUpdates: booleanFrom(value.checkForUpdates, defaultPreferences.checkForUpdates),
    quickTerminal: booleanFrom(value.quickTerminal, defaultPreferences.quickTerminal),
    quickTerminalShortcut: typeof value.quickTerminalShortcut === "string" && value.quickTerminalShortcut.length <= 48 && isGlobalShortcut(value.quickTerminalShortcut) && usableQuickShortcut(value.quickTerminalShortcut) ? value.quickTerminalShortcut : defaultPreferences.quickTerminalShortcut,
    quickTerminalHeight: numberIn(value.quickTerminalHeight, defaultPreferences.quickTerminalHeight, 0.25, 0.9),
    quickTerminalHideOnBlur: booleanFrom(value.quickTerminalHideOnBlur, defaultPreferences.quickTerminalHideOnBlur),
    quickTerminalKeepRunning: booleanFrom(value.quickTerminalKeepRunning, defaultPreferences.quickTerminalKeepRunning),
    profileLooks: sanitizeLooks(value.profileLooks, customThemes),
    followSystemTheme: booleanFrom(value.followSystemTheme, defaultPreferences.followSystemTheme),
    darkThemeId: normalizeThemeId(value.darkThemeId, customThemes) ?? defaultPreferences.darkThemeId,
    lightThemeId: normalizeThemeId(value.lightThemeId, customThemes) ?? defaultPreferences.lightThemeId,
    markAdministratorWindows: booleanFrom(value.markAdministratorWindows, defaultPreferences.markAdministratorWindows),
    terminalImages: booleanFrom(value.terminalImages, defaultPreferences.terminalImages),
    clipboardWrite: booleanFrom(value.clipboardWrite, defaultPreferences.clipboardWrite),
    fontLigatures: booleanFrom(value.fontLigatures, defaultPreferences.fontLigatures),
    savedCommands: sanitizeSavedCommands(value.savedCommands),
    highlights: sanitizeHighlights(value.highlights),
    screenReaderMode: booleanFrom(value.screenReaderMode, defaultPreferences.screenReaderMode),
    followContrastThemes: booleanFrom(value.followContrastThemes, defaultPreferences.followContrastThemes),
    commandBlocks: booleanFrom(value.commandBlocks, defaultPreferences.commandBlocks),
    startupWorkspace: stringFrom(value.startupWorkspace, defaultPreferences.startupWorkspace, 64),
    syncFile: typeof value.syncFile === "string" && value.syncFile.length <= 1024 && /\.json$/i.test(value.syncFile) ? value.syncFile : "",
    keybindings,
  };
}

/** Preferences written by 0.x builds: drop the Nebula Shell profile and move Find off Ctrl+F, which shells use. */
export function migrateLegacy(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const bindings = isRecord(value.keybindings) ? { ...value.keybindings } : {};
  if (bindings.find === "Ctrl+F") bindings.find = defaultKeybindings.find;
  return {
    ...value,
    defaultProfileId: value.defaultProfileId === "nebula" ? "" : value.defaultProfileId,
    terminalOpacity: value.terminalOpacity === 0.96 ? defaultPreferences.terminalOpacity : value.terminalOpacity,
    terminalPadding: value.terminalPadding === 14 ? defaultPreferences.terminalPadding : value.terminalPadding,
    keybindings: bindings,
  };
}

export function loadPreferences(): AppearancePreferences {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return sanitizePreferences(JSON.parse(saved));
    for (const key of LEGACY_STORAGE_KEYS) {
      const legacy = localStorage.getItem(key);
      if (legacy) return sanitizePreferences(migrateLegacy(JSON.parse(legacy)));
    }
  } catch {
    // Corrupt preferences fall back to defaults rather than blocking startup.
  }
  return defaultPreferences;
}

export function savePreferences(value: AppearancePreferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizePreferences(value)));
  } catch {
    // The storage can be full: builds before 3.1 kept the background image in it. The
    // current settings stay active for this run even when they cannot be persisted.
  }
}

export function exportAppearance(preferences: AppearancePreferences): void {
  // An imported color scheme travels with the file that uses it.
  const customTheme = preferences.customThemes.find((theme) => theme.id === preferences.themeId);
  download("shelduck-theme.json", JSON.stringify({ version: 2, appearance: pickThemePreferences(preferences), customTheme }, null, 2));
}

/**
 * Reads a theme file and returns a function that applies it, so settings changed
 * while the file was being read are kept.
 */
export async function importAppearance(file: File): Promise<(current: AppearancePreferences) => AppearancePreferences> {
  if (file.size > 1_000_000) throw new Error("This theme file is too large.");
  const parsed = JSON.parse(await file.text()) as { version?: number; appearance?: unknown; preferences?: unknown; customTheme?: unknown };
  const imported = parsed.version === 2 ? parsed.appearance : parsed.version === 1 ? parsed.preferences : undefined;
  if (!isRecord(imported)) throw new Error("This is not a Shelduck theme file.");
  const customTheme = isCustomTheme(parsed.customTheme) ? parsed.customTheme : null;
  return (current) => {
    const customThemes = customTheme
      ? [...current.customThemes.filter((theme) => theme.id !== customTheme.id), customTheme].slice(-MAX_CUSTOM_THEMES)
      : current.customThemes;
    return { ...current, customThemes, ...pickThemePreferences(sanitizePreferences({ ...current, ...imported, customThemes })) };
  };
}
