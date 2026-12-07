import { loadInstalled, permissionsOf, saveInstalled, withExtension, withoutExtension, type ExtensionPackage, type InstalledExtension } from "./extensions";
import { forgetPluginStorage, startPlugin, type PluginBridge, type RunningPlugin } from "./plugins";
import { version } from "../package.json";
import { isAccountKey, loadAccount, saveAccount, sendUsage, service, ServiceError, type Account } from "./cloud";
import { openPath } from "./fileLinks";
import { language, plural, setLanguage, t } from "./i18n";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, ProgressBarStatus } from "@tauri-apps/api/window";
import { AppWindow, ArrowDownToLine, FileCode, FileDown, FolderOpen, Maximize2, SquareTerminal as TerminalSquare, ArrowLeftRight, ArrowUpToLine, ClipboardCheck, ClipboardPaste, Columns2, Combine, Copy, CopyPlus, Equal, Eraser, Eye, EyeOff, Globe, Hourglass, Keyboard, Lock, LockOpen, Minus, Monitor, Palette, FolderMinus, FolderPlus, History, PanelTopClose, Pencil, Pin, PinOff, Play, Plus, LayoutPanelTop, Radio, Rows2, Save, ScrollText, Search, Settings2, ShieldCheck, Undo2, SquareArrowOutUpRight, SquareX, TextCursorInput, TextSelect, Video, X, ZoomIn, ZoomOut, Blocks } from "lucide-react";
import Titlebar, { tabTitle } from "./components/Titlebar";
import TerminalPane, { type FinishedCommand } from "./components/TerminalPane";
import RecordingPlayer from "./components/RecordingPlayer";
import { parseCast } from "./recording";
import { clearHistory, historyGroup, loadHistory, rememberCommand, withShellHistory, type HistoryEntry } from "./history";
import { arrangeTabs, joinGroup, leaveGroup, newGroup, ungroup, updateGroup } from "./tabGroups";
import { differs, readSettingsFile, settingsFileText } from "./settingsFile";
import { workspaceFor } from "./workspaceFinder";
import { finishedMessage, notify, spokenMessage } from "./notify";
import UpdateBanner from "./components/UpdateBanner";
import { automaticCheckDue, checkForUpdate, dismiss as dismissUpdate, isDismissed, markChecked, type UpdateInfo } from "./updates";
import SearchBar from "./components/SearchBar";
import Menu, { type MenuEntry } from "./components/Menu";
import ProfileIcon from "./components/ProfileIcon";
import { defaultKeybindings, defaultPreferences, isPreferencesKey, loadPreferences, sanitizePreferences, savePreferences } from "./preferences";
import { administratorLaunch, isAdministrator, openAsAdministrator } from "./administrator";
import { clearSession, forgetWindowSession, loadSession, pinnedFirst, restoreSnapshot, shiftTab, snapshotOf, saveSession, saveWindowSession, takeWindowSessions } from "./session";
import { describe as describeWorkspace, loadWorkspaces, openWorkspace, saveWorkspaces, suggestName, withWorkspace, type Workspace } from "./workspaces";
import { pickProfile, previewProfiles, sshTarget, sshTargetProfile, profileCommandLabel, profileGroup, profileGroupLabels, profileMenuSections, profileTag, refreshTabProfiles } from "./profiles";
import { detectProfiles } from "./customProfiles";
import * as splash from "./splash";
import { isQuickTerminal, isTabsWindow, transferId } from "./windowKind";
import { lookFor, windowLook, withLook } from "./looks";
import { windowProgress, type Progress } from "./progress";
import { blanksIn, commandInput, fillBlanks, lastBlankValues, rememberBlankValues, savedCommandLabel } from "./savedCommands";
import { folderParts, loadRecentFolders, rememberFolder, saveRecentFolders } from "./recentFolders";
import { applySynced, digestOf, loadSyncState, readSyncDocument, saveSyncState, syncDocument, syncedPart } from "./sync";
import { readableOn } from "./color";
import { backgroundLayers, forgetBackgroundImage, loadBackgroundImage } from "./background";
import { resolveTheme, tabColors, themes, tabColorValue } from "./themes";
import { MAX_PANES, computeLayout, dividerFor, evenLayout, findNeighbor, insertBeside, minimumExtent, nodeAt, normalizeLayout, paneIds, paneLeaf, removePane, renamePanes, resizePair, setSplitSizes, splitPane, swapPanes, type Divider, type FocusDirection, type LayoutNode, type Rect } from "./layout";
import { matchesShortcut } from "./keys";
import { getPane } from "./paneRegistry";
import { SILENCE_SECONDS, TabWatcher } from "./tabWatch";
import { forgetScreens, pruneScreens, restoredLine, saveScreens, screenKey, withScreens } from "./screens";
import { fileManagerName, isWindows, platform, arch } from "./platform";
import ResizeEdges from "./components/ResizeEdges";
import BackgroundImage from "./components/BackgroundImage";
import type { PaletteCommand } from "./components/CommandPalette";
import type { SettingsPage } from "./components/SettingsPanel";
import type { AppearancePreferences, DefaultTerminal, HandoffInfo, Highlight, Launchers, SavedCommand, SessionSnapshot, SplitDirection, TabColor, TabWatch, TerminalPaneModel, TerminalProfile, TerminalTab } from "./types";

const SettingsPanel = lazy(() => import("./components/SettingsPanel"));
const CommandPalette = lazy(() => import("./components/CommandPalette"));
const FindEverywhere = lazy(() => import("./components/FindEverywhere"));

/** How this copy of the app was started. */
interface Launch {
  folder?: string;
  /** The profile of the first tab, when it isn't the default one. */
  profileId?: string;
  forHandoff: boolean;
  handoffs: HandoffInfo[];
  /** Tabs to open instead of the saved session: a window's own, or those moved into it. */
  restored?: { tabs: TerminalTab[]; activeTabId: string } | null;
}

/** A tab on its way to another window (windows.rs keeps it until that window asks). */
interface TabTransfer {
  kind: "tab";
  tab: Pick<TerminalTab, "id" | "title" | "customTitle" | "color" | "pinned" | "layout" | "activePaneId" | "panes">;
}

/** The tabs another window had when the app closed. */
interface WindowTransfer {
  kind: "window";
  snapshot: unknown;
}

/** A launch that found only the notification area icon, with the folder it asked for. */
interface LaunchTransfer {
  kind: "launch";
  folder?: string | null;
}

/** Windows that keep tabs in the session: the main one and the windows opened for tabs. */
const savesSession = !isAdministrator && !isQuickTerminal;
/** Administrator windows exist on Windows, through UAC; elsewhere there's sudo. */
const offersAdministrator = isWindows && !isAdministrator;
const windowLabel = isTauri() ? getCurrentWindow().label : "main";

function tabFromTransfer(transfer: TabTransfer["tab"]): TerminalTab {
  return { ...transfer, broadcast: false };
}

/** Where a tab dropped on the panes in front goes: beside which pane, on which side. */
interface DockTarget {
  paneId: string;
  side: "left" | "right" | "top" | "bottom";
}

/** Tabs that "close others" and "close to the right" may close: never pinned ones. */
function closable(tabs: TerminalTab[]): string[] {
  return tabs.filter((tab) => !tab.pinned).map((tab) => tab.id);
}

const TAB_CLOSE_MS = 150;
/** Closed tabs kept to open again. */
const MAX_CLOSED_TABS = 10;
/** Smallest pane a split or a divider drag may produce, in pixels. */
const MIN_PANE_WIDTH = 120;
const MIN_PANE_HEIGHT = 72;

const arrowDirections: Record<string, FocusDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

type OpenMenu =
  | { kind: "profiles"; x: number; y: number }
  | { kind: "tab"; tabId: string; x: number; y: number }
  | { kind: "group"; groupId: string; x: number; y: number }
  | { kind: "terminal"; x: number; y: number };

/** A question before an action; `input` asks for a value (a name) first. */
type Confirmation = { title: string; body: string; action: string; inputs?: { label: string; value: string; maxLength?: number }[]; run: (values: string[]) => void; alternative?: { action: string; run: () => void } };

function makePane(profile: TerminalProfile, cwd?: string): TerminalPaneModel {
  return { id: crypto.randomUUID(), profile, cwd };
}

function makeTab(profile: TerminalProfile, cwd?: string): TerminalTab {
  const pane = makePane(profile, cwd);
  return { id: crypto.randomUUID(), title: profile.name, panes: [pane], layout: paneLeaf(pane.id), activePaneId: pane.id };
}

/** A tab for a console Windows handed over; its title is the console's own. */
function makeHandoffTab(profile: TerminalProfile, handoff: HandoffInfo): TerminalTab {
  const tab = makeTab(profile);
  return { ...tab, title: handoff.title || "Console", panes: tab.panes.map((pane) => ({ ...pane, handoffId: handoff.id })) };
}

function paneElement(paneId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.pane[data-pane-id="${paneId}"]`);
}

/** One pixel before a pane that doesn't start at the tab's edge belongs to the divider there. */
const edge = (start: number) => (start > 1e-6 ? 1 : 0);

const WHOLE_TAB: Rect = { x: 0, y: 0, width: 1, height: 1 };

/** Whether a media query matches, following its changes (dark mode, contrast themes). */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** Where the background image is drawn from, once it's read. `onGone` hears of an image that isn't kept anymore. */
function useBackgroundUrl(image: string | undefined, onGone: (image: string) => void): string | undefined {
  const [read, setRead] = useState<{ image: string; url: string }>();
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;
  useEffect(() => {
    if (!image || image.startsWith("data:")) return;
    let url: string | undefined;
    let stale = false;
    loadBackgroundImage(image).then((blob) => {
      if (stale) return;
      if (!blob) return onGoneRef.current(image);
      url = URL.createObjectURL(blob);
      setRead({ image, url });
    }, () => undefined);
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [image]);
  if (image?.startsWith("data:")) return image;
  return read && read.image === image ? read.url : undefined;
}

function paneStyle(rect: Rect | undefined): CSSProperties {
  if (!rect) return { display: "none" };
  return {
    left: `calc(${rect.x * 100}% + ${edge(rect.x)}px)`,
    top: `calc(${rect.y * 100}% + ${edge(rect.y)}px)`,
    width: `calc(${rect.width * 100}% - ${edge(rect.x)}px)`,
    height: `calc(${rect.height * 100}% - ${edge(rect.y)}px)`,
  };
}

function dividerStyle({ rect, direction }: Divider): CSSProperties {
  return direction === "vertical"
    ? { left: `${rect.x * 100}%`, top: `calc(${rect.y * 100}% + ${edge(rect.y)}px)`, width: 1, height: `calc(${rect.height * 100}% - ${edge(rect.y)}px)` }
    : { top: `${rect.y * 100}%`, left: `calc(${rect.x * 100}% + ${edge(rect.x)}px)`, height: 1, width: `calc(${rect.width * 100}% - ${edge(rect.x)}px)` };
}

/** Shells often report their executable path as the title; show the profile name instead. */
function cleanTitle(title: string, profile: TerminalProfile): string {
  const trimmed = title.replace(/^Administrator:\s*/i, "").trim();
  if (!trimmed || /^[a-z]:\\.*\.exe$/i.test(trimmed) || /\\(pwsh|powershell|cmd|bash|wsl)\.exe$/i.test(trimmed)) return profile.name;
  return trimmed;
}

export default function App() {
  const nativeHost = isTauri();
  const [profiles, setProfiles] = useState<TerminalProfile[]>(nativeHost ? [] : previewProfiles);
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  // An admin window starts with the settings of the window that opened it.
  const [preferences, setPreferences] = useState<AppearancePreferences>(() => {
    const launch = administratorLaunch();
    return launch?.preferences ? sanitizePreferences(launch.preferences) : loadPreferences();
  });
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  // Before anything renders, so every text below speaks the language picked.
  setLanguage(preferences.language);
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | undefined>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The palette also switches tabs: the same list, with the open tabs only.
  /** What the palette lists: commands, the open tabs, or the command history. */
  const [paletteMode, setPaletteMode] = useState<"commands" | "tabs" | "history">("commands");
  const [findEverywhereOpen, setFindEverywhereOpen] = useState(false);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchSignal, setSearchSignal] = useState({ nonce: 0, backwards: false });
  const [searchResult, setSearchResult] = useState<{ index: number; count: number } | null>(null);
  const searchOptions = useMemo(() => ({
    caseSensitive: preferences.searchCaseSensitive,
    wholeWord: preferences.searchWholeWord,
    regex: preferences.searchRegex,
  }), [preferences.searchCaseSensitive, preferences.searchRegex, preferences.searchWholeWord]);
  const [activity, setActivity] = useState<ReadonlySet<string>>(() => new Set());
  const [finished, setFinished] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [closing, setClosing] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  /** Read out by screen readers, and by nothing else. The count makes a repeat a new message. */
  const [announcement, setAnnouncement] = useState<{ text: string; count: number }>({ text: "", count: 0 });
  // OSC 9;4 progress by tab, the latest report last.
  const [progress, setProgress] = useState<ReadonlyMap<string, Progress>>(() => new Map());
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [resizingDivider, setResizingDivider] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  // Restored tabs that aren't in front start their shells once the one in front is up.
  const [deferredTabs, setDeferredTabs] = useState<ReadonlySet<string>>(() => new Set());
  const deferredTabsRef = useRef(deferredTabs);
  deferredTabsRef.current = deferredTabs;
  const hydratedRef = useRef(false);
  const removeTabsRef = useRef<(ids: string[], remember?: boolean) => void>(() => undefined);
  /** Tabs closed lately, the newest last, with what each pane showed, to open again. */
  const closedTabsRef = useRef<{ title: string; snapshot: SessionSnapshot; screens: string[]; closedAt: number }[]>([]);
  const closingWindowRef = useRef(false);
  /** Tabs playing their close animation; they are gone as far as every action is concerned. */
  const closingRef = useRef(new Set<string>());
  const [micaFailed, setMicaFailed] = useState(false);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const activePane = activeTab?.panes.find((pane) => pane.id === activeTab.activePaneId) ?? activeTab?.panes[0];
  // What the window draws with: an admin window's red accent, each profile's own look,
  // and the chrome in the colors of the pane in front.
  const forcedColors = useMediaQuery("(forced-colors: active)");
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const backgroundUrl = useBackgroundUrl(preferences.backgroundMode === "image" ? preferences.backgroundImage : undefined, (image) => {
    setPreferences((current) => current.backgroundImage === image ? { ...current, backgroundImage: undefined, backgroundMode: isWindows ? "mica" : "solid" } : current);
  });
  const drawn = useMemo(() => {
    // An image background is a plain one until its image is read.
    const shown: AppearancePreferences = preferences.backgroundMode === "image" && !backgroundUrl ? { ...preferences, backgroundMode: "solid" } : preferences;
    return windowLook(shown, isAdministrator, forcedColors ? (prefersDark ? "dark" : "light") : undefined);
  }, [backgroundUrl, forcedColors, prefersDark, preferences]);
  const lookOf = useMemo(() => {
    const cache = new Map<string, AppearancePreferences>();
    return (profileId: string | undefined) => {
      if (!profileId) return drawn;
      const look = cache.get(profileId) ?? lookFor(drawn, profileId);
      cache.set(profileId, look);
      return look;
    };
  }, [drawn]);
  const activeLook = lookOf(activePane?.profile.id);
  const activeProfileIdRef = useRef(activePane?.profile.id);
  activeProfileIdRef.current = activePane?.profile.id;
  const theme = resolveTheme(activeLook.themeId, activeLook.customThemes);
  // Over an image, the terminal's background thins out to let it through.
  const surface = drawn.backgroundMode === "image" ? backgroundLayers(drawn.backgroundImageOpacity, drawn.terminalOpacity).surface : drawn.terminalOpacity;
  const overlayOpen = settingsOpen || paletteOpen || findEverywhereOpen || confirmation !== null;
  // A tab closed mid-rename takes its editor with it, so only a live tab counts.
  const renaming = renamingTabId !== null && tabs.some((tab) => tab.id === renamingTabId && !closing.has(tab.id));
  const renamingRef = useRef(renaming);
  renamingRef.current = renaming;

  /**
   * `launch.folder` is the folder the app was started with (`shelduck C:\Projects`).
   * A copy started for a console Windows handed over opens only that console's tab.
   */
  const hydrateWorkspace = useCallback((detected: TerminalProfile[], launch: Launch = { forHandoff: false, handoffs: [] }) => {
    setProfiles(detected);
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      setReady(true);
      // An admin window opens what it was asked for, never the tabs of a past session.
      const restored = launch.restored !== undefined
        ? launch.restored
        : preferencesRef.current.restoreSession && savesSession && !isTabsWindow ? loadSession(detected) : null;
      const first = pickProfile(detected, launch.profileId ?? preferencesRef.current.defaultProfileId);
      const wantsTab = launch.folder || (!restored && !launch.forHandoff);
      const opened = first && wantsTab ? [makeTab(first, launch.folder)] : [];
      if (first) opened.push(...launch.handoffs.map((handoff) => makeHandoffTab(first, handoff)));
      const all = [...restored?.tabs ?? [], ...opened];
      const activeId = opened.at(-1)?.id ?? restored?.activeTabId ?? "";
      setTabs(all);
      setActiveTabId(activeId);
      setDeferredTabs(new Set(restored?.tabs.map((tab) => tab.id).filter((id) => id !== activeId)));
      const front = all.find((tab) => tab.id === activeId) ?? all[0];
      const shell = front?.panes.find((pane) => pane.id === front.activePaneId) ?? front?.panes[0];
      if (shell) {
        splash.advance("session", t("Starting {name}", { name: shell.profile.name }));
        // A shell that prints nothing yet (an ssh login, say) still gets its window.
        window.setTimeout(splash.finish, 3000);
      } else {
        splash.finish();
      }
      return;
    }
    setTabs((current) => refreshTabProfiles(current, detected));
  }, []);


  const splashReady = useCallback(() => splash.finish(), []);

  const reportProgress = useCallback((tabId: string, report: Progress | null) => {
    setProgress((current) => {
      if (!report && !current.has(tabId)) return current;
      const next = new Map(current);
      next.delete(tabId);
      if (report) next.set(tabId, report);
      return next;
    });
  }, []);

  /** Detects profiles again after custom profiles changed; open panes keep running. */
  const refreshProfiles = useCallback(async () => {
    try {
      hydrateWorkspace(await detectProfiles());
    } catch {
      // Keep the current list; the next launch detects again.
    }
  }, [hydrateWorkspace]);

  useEffect(() => {
    savePreferences(preferences);
    const root = document.documentElement;
    root.style.setProperty("--accent", activeLook.accent);
    root.style.setProperty("--term-bg", theme.background);
    root.style.setProperty("--term-fg", theme.foreground);
    root.dataset.scheme = theme.scheme;
    root.dataset.animation = preferences.animationLevel;
    root.dataset.density = preferences.tabDensity;
    root.dataset.background = drawn.backgroundMode === "mica" && (micaFailed || !isWindows) ? "solid" : drawn.backgroundMode;
    root.dataset.host = nativeHost ? "native" : "browser";
    root.dataset.platform = platform;
    root.style.setProperty("--on-accent", readableOn(activeLook.accent));
    root.style.setProperty("--term-surface", surface >= 1 ? theme.background : `color-mix(in srgb, ${theme.background} ${Math.round(surface * 100)}%, transparent)`);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme.background);
    splash.rememberLook({ background: theme.background, foreground: theme.foreground, accent: activeLook.accent, scheme: theme.scheme, animation: preferences.animationLevel, language: language(), starting: t("Starting"), startingApp: t("Starting Shelduck") });
  }, [activeLook.accent, drawn.backgroundMode, micaFailed, nativeHost, preferences, surface, theme]);

  // The taskbar button shows the progress of the tab in front, or of one in the background.
  const shownProgress = windowProgress(progress, activeTabId);
  useEffect(() => {
    if (!nativeHost) return;
    const state = shownProgress
      ? { status: shownProgress.state as ProgressBarStatus, progress: shownProgress.value }
      : { status: ProgressBarStatus.None };
    void getCurrentWindow().setProgressBar(state).catch(() => undefined);
  }, [nativeHost, shownProgress?.state, shownProgress?.value]);

  // The theme picked last for each scheme is the one "Follow Windows" comes back to.
  useEffect(() => {
    const slot = resolveTheme(preferences.themeId, preferences.customThemes).scheme === "dark" ? "darkThemeId" : "lightThemeId";
    if (preferences[slot] !== preferences.themeId) setPreferences((current) => ({ ...current, [slot]: current.themeId }));
  }, [preferences]);

  useEffect(() => {
    if (!preferences.followSystemTheme) return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => setPreferences((current) => {
      const id = media.matches ? current.darkThemeId : current.lightThemeId;
      if (id === current.themeId) return current;
      const next = resolveTheme(id, current.customThemes);
      return { ...current, themeId: next.id, accent: next.accent };
    });
    follow();
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, [preferences.followSystemTheme]);

  // Once the shell in front is up and the loading screen gone, the other restored tabs
  // start, one at a time so typing in the first one stays smooth.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer = 0;
    const startNext = () => {
      const [next] = deferredTabsRef.current;
      if (cancelled || next === undefined) return;
      setDeferredTabs((current) => new Set([...current].filter((id) => id !== next)));
      timer = window.setTimeout(startNext, 120);
    };
    void splash.finished.then(startNext);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready]);

  useEffect(() => {
    if (deferredTabs.has(activeTabId)) setDeferredTabs((current) => new Set([...current].filter((id) => id !== activeTabId)));
  }, [activeTabId, deferredTabs]);

  useEffect(() => {
    if (!nativeHost) return;
    // Mica needs Windows 11; elsewhere fall back to an opaque window instead of a see-through one.
    void invoke("set_window_effect", { mode: preferences.backgroundMode, dark: theme.scheme === "dark" })
      .then(() => setMicaFailed(false))
      .catch(() => setMicaFailed(preferences.backgroundMode === "mica"));
  }, [nativeHost, preferences.backgroundMode, theme.scheme]);

  useEffect(() => {
    if (!hydratedRef.current || !preferences.restoreSession || !tabs.length || !savesSession) return;
    const screens = preferences.restoreScreens ? (paneId: string) => screenKey(windowLabel, paneId) : undefined;
    if (isTabsWindow) saveWindowSession(windowLabel, tabs, activeTabId, screens);
    else saveSession(tabs, activeTabId, screens);
  }, [tabs, activeTabId, preferences.restoreSession, preferences.restoreScreens]);

  // What each pane shows, for the next launch: the panes that printed something, every
  // 15 seconds, and all of them when the window closes.
  const changedScreensRef = useRef(new Set<string>());
  const saveScreensNow = useCallback(async (all: boolean) => {
    const { restoreSession, restoreScreens } = preferencesRef.current;
    if (!savesSession || !hydratedRef.current || !restoreSession || !restoreScreens) return;
    const panes = tabsRef.current.filter((tab) => !closingRef.current.has(tab.id)).flatMap((tab) => tab.panes);
    const screens = new Map<string, string>();
    for (const pane of panes) {
      if (!all && !changedScreensRef.current.has(pane.id)) continue;
      const screen = getPane(pane.id)?.screen();
      if (screen !== undefined) screens.set(screenKey(windowLabel, pane.id), screen);
    }
    changedScreensRef.current.clear();
    await saveScreens(windowLabel, screens, new Set(panes.map((pane) => screenKey(windowLabel, pane.id)))).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!savesSession) return;
    const timer = window.setInterval(() => void saveScreensNow(false), 15_000);
    return () => window.clearInterval(timer);
  }, [saveScreensNow]);

  useEffect(() => {
    if (savesSession && (!preferences.restoreSession || !preferences.restoreScreens)) void forgetScreens().catch(() => undefined);
  }, [preferences.restoreSession, preferences.restoreScreens]);

  useEffect(() => {
    if (savesSession && !isTabsWindow) void pruneScreens().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 2400);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    setActivity((current) => {
      if (!current.has(activeTabId)) return current;
      const next = new Set(current);
      next.delete(activeTabId);
      return next;
    });
    setFinished((current) => {
      if (!current.has(activeTabId)) return current;
      const next = new Map(current);
      next.delete(activeTabId);
      return next;
    });
  }, [activeTabId]);

  // Look for a new version a few seconds after launch, at most once a day.
  useEffect(() => {
    // Updates install from an ordinary window, so the app never restarts elevated.
    if (isAdministrator || isQuickTerminal || !preferences.checkForUpdates || !automaticCheckDue()) return;
    const timer = window.setTimeout(() => {
      markChecked();
      void checkForUpdate()
        .then((info) => {
          if (info && !isDismissed(info.version)) setUpdate(info);
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [preferences.checkForUpdates]);

  /** The user can't see this tab: another tab is in front, or the window is in the background. */
  const tabUnseen = useCallback((tabId: string) => document.hidden || !document.hasFocus() || tabId !== activeTabIdRef.current, []);

  const commandFinished = useCallback((tabId: string, command: FinishedCommand, pane?: TerminalPaneModel) => {
    const { notifyLongCommands, longCommandSeconds, keepHistory, announceCommands } = preferencesRef.current;
    if (keepHistory && command.line && !pane?.readOnly) {
      rememberCommand({ command: command.line, at: Date.now(), cwd: pane?.cwd, shell: pane?.profile.name, code: command.code });
    }
    // Plugins that may see commands hear about it; a command typed after a space stays private.
    if (command.line && !command.line.startsWith(" ")) {
      for (const plugin of pluginsRef.current.values()) plugin.commandFinished({ line: command.line, code: command.code, seconds: command.seconds, folder: pane?.cwd, shell: pane?.profile.name });
    }
    if (announceCommands) {
      const finishedIn = tabsRef.current.find((candidate) => candidate.id === tabId);
      const spoken = spokenMessage(command, finishedIn ? tabTitle(finishedIn) : "Shelduck");
      if (spoken) setAnnouncement((current) => ({ text: spoken, count: current.count + 1 }));
    }
    if (!notifyLongCommands || command.seconds < longCommandSeconds || !tabUnseen(tabId)) return;
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    if (tabId !== activeTabIdRef.current) {
      setFinished((current) => new Map(current).set(tabId, command.code === null || command.code === 0));
    }
    const { title, body } = finishedMessage(command, tab ? tabTitle(tab) : "Shelduck");
    notify(title, body);
  }, [tabUnseen]);

  /** A highlight that asked to be told, at most every 30 seconds per tab. */
  const lastHighlightRef = useRef(new Map<string, number>());
  const highlightSeen = useCallback((tabId: string, highlight: Highlight, line: string) => {
    if (!tabUnseen(tabId)) return;
    const key = `${tabId}:${highlight.id}`;
    const now = Date.now();
    if (now - (lastHighlightRef.current.get(key) ?? 0) < 30_000) return;
    lastHighlightRef.current.set(key, now);
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    notify(t("{text} in {tab}", { text: highlight.text.trim(), tab: tab ? tabTitle(tab) : "Shelduck" }), line.slice(0, 200));
    if (tabId !== activeTabIdRef.current) setActivity((current) => current.has(tabId) ? current : new Set([...current, tabId]));
  }, [tabUnseen]);

  /** OSC 9 / OSC 777 from a program: shown when its tab is out of sight. */
  const programNotification = useCallback((tabId: string, title: string, body: string) => {
    if (!preferencesRef.current.notifyLongCommands || !tabUnseen(tabId)) return;
    notify(title, body);
  }, [tabUnseen]);

  const closeWindow = useCallback(() => {
    if (!nativeHost) return;
    closingWindowRef.current = true;
    void getCurrentWindow().close();
  }, [nativeHost]);

  useEffect(() => {
    if (!nativeHost) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onCloseRequested(async (event) => {
      const count = tabsRef.current.filter((tab) => !closingRef.current.has(tab.id)).length;
      if (!closingWindowRef.current && preferencesRef.current.confirmCloseMultipleTabs && count > 1) {
        event.preventDefault();
        setConfirmation({ title: t("Close {count} tabs?", { count }), body: t("Every shell running in this window will be stopped."), action: t("Close all"), run: closeWindow });
        return;
      }
      // A window closed while others stay open takes its tabs with it, as in Windows
      // Terminal. The last one keeps them for the next launch.
      if (savesSession && await invoke<number>("terminal_window_count").catch(() => 1) > 1) {
        if (isTabsWindow) forgetWindowSession(windowLabel);
        else clearSession();
        await forgetScreens(windowLabel).catch(() => undefined);
      } else {
        await saveScreensNow(true);
      }
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; });
    return () => { disposed = true; unlisten?.(); };
  }, [closeWindow, nativeHost, saveScreensNow]);

  useEffect(() => {
    if (!nativeHost) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onDragDropEvent((event) => {
      if (event.payload.type === "drop" && event.payload.paths.length) dropFilesRef.current(event.payload.paths);
    }).then((dispose) => { if (disposed) dispose(); else unlisten = dispose; });
    return () => { disposed = true; unlisten?.(); };
  }, [nativeHost]);

  /** Files dropped on the window: their paths typed in the pane in front, or, on an SSH pane, copied to the server if asked. */
  const dropFilesRef = useRef<(paths: string[]) => void>(() => undefined);
  dropFilesRef.current = (paths) => {
    const insert = () => window.dispatchEvent(new CustomEvent("shelduck:insert-paths", { detail: paths }));
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const pane = tab?.panes.find((candidate) => candidate.id === tab.activePaneId);
    if (!pane || pane.profile.kind !== "ssh" || pane.readOnly || pane.playback) return insert();
    const server = pane.profile.name;
    const folder = getPane(pane.id)?.remoteFolder();
    setConfirmation({
      title: plural(paths.length, "Copy {count} file to {server}?", "Copy {count} files to {server}?", { server }),
      body: folder
        ? t("They go to {folder}, the folder the shell is in, with scp and the connection's key.", { folder })
        : t("They go to your home folder on the server, with scp and the connection's key."),
      action: t("Copy to the server"),
      // Once the dialog is gone, so the pane has the focus again and takes the text.
      alternative: { action: t("Type their paths"), run: () => window.setTimeout(insert, 50) },
      run: () => {
        setNotice(t("Copying to {server}…", { server }));
        invoke("upload_files", { profileId: pane.profile.id, files: paths, folder: folder ?? null })
          .then(() => setNotice(plural(paths.length, "Copied {count} file to {server}", "Copied {count} files to {server}", { server })))
          .catch((error: unknown) => setNotice(t(String(error))));
      },
    });
  };

  const resolveProfile = useCallback((profileId?: string) => pickProfile(profiles, profileId ?? preferences.defaultProfileId), [preferences.defaultProfileId, profiles]);

  /** The focused pane's folder, when new tabs and splits should open there. */
  const currentFolder = useCallback(() => {
    if (!preferencesRef.current.openInCurrentFolder) return undefined;
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    return tab?.panes.find((pane) => pane.id === tab.activePaneId)?.cwd;
  }, []);

  const openNewTab = useCallback((profileId?: string, folder?: string) => {
    const profile = resolveProfile(profileId);
    if (!profile) return;
    const next = makeTab(profile, folder ?? currentFolder());
    setTabs((current) => [...current, next]);
    setActiveTabId(next.id);
  }, [currentFolder, resolveProfile]);

  /** `user@server` typed in the palette: a tab connected to it. */
  const paletteSsh = useCallback((query: string): PaletteCommand[] => {
    const target = sshTarget(query);
    if (!target) return [];
    return [{
      id: "ssh-to", group: "SSH", label: t("Connect to {name}", { name: target }), detail: t("New tab"), icon: <Globe size={15} />,
      run: () => {
        const next = makeTab(sshTargetProfile(target));
        setTabs((current) => [...current, next]);
        setActiveTabId(next.id);
      },
    }];
  }, []);

  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => loadWorkspaces());
  const changeWorkspaces = useCallback((next: Workspace[]) => {
    setWorkspaces(next);
    saveWorkspaces(next);
  }, []);

  /** Asks for a name, then saves the open tabs (splits, folders, names, colors) under it. */
  const saveTabsAsWorkspace = useCallback(() => {
    const live = tabsRef.current.filter((tab) => !closingRef.current.has(tab.id));
    if (live.length === 0) return;
    setConfirmation({
      title: t("Save these tabs as a workspace"),
      body: plural(
        live.length,
        "{count} tab, with their splits and folders. Open them again from the new-tab menu or the command palette; a workspace with the same name is replaced.",
        "{count} tabs, with their splits and folders. Open them again from the new-tab menu or the command palette; a workspace with the same name is replaced.",
      ),
      action: t("Save"),
      inputs: [{ label: t("Name"), value: suggestName(live, workspaces) }],
      run: ([name = ""]) => {
        changeWorkspaces(withWorkspace(workspaces, name, tabsRef.current.filter((tab) => !closingRef.current.has(tab.id)), activeTabIdRef.current));
        setNotice(t("Saved “{name}”", { name: name.trim() }));
      },
    });
  }, [changeWorkspaces, workspaces]);

  /** Opens a workspace's tabs next to the ones already open. */
  // Workspaces that find you: a shell going into a workspace's folder offers to open it,
  // once a run. Panes coming back in their folder don't count: they didn't go anywhere.
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const homeRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (nativeHost) void invoke<string | null>("home_folder").then((home) => { homeRef.current = home ?? undefined; }).catch(() => undefined);
  }, [nativeHost]);
  const offeredRef = useRef(new Set<string>());
  const [workspaceOffer, setWorkspaceOffer] = useState<Workspace | null>(null);
  const offerWorkspace = useCallback((cwd: string, previous: string | undefined) => {
    const found = workspaceFor(cwd, workspacesRef.current, homeRef.current);
    if (!found || offeredRef.current.has(found.id)) return;
    if (previous && workspaceFor(previous, workspacesRef.current, homeRef.current)?.id === found.id) return;
    offeredRef.current.add(found.id);
    setWorkspaceOffer(found);
  }, []);
  useEffect(() => {
    if (!workspaceOffer) return;
    const timer = window.setTimeout(() => setWorkspaceOffer(null), 15_000);
    return () => window.clearTimeout(timer);
  }, [workspaceOffer]);

  const openSavedWorkspace = useCallback((workspace: Workspace) => {
    offeredRef.current.add(workspace.id);
    const opened = openWorkspace(workspace, profiles);
    if (!opened) {
      setNotice(t("“{name}” couldn't be opened", { name: workspace.name }));
      return;
    }
    setTabs((current) => [...current, ...opened.tabs]);
    setActiveTabId(opened.activeTabId);
  }, [profiles]);

  /** Opens an admin window through UAC. An admin window opens a tab instead: it already is one. */
  const openAsAdmin = useCallback((profileId?: string, folder?: string) => {
    if (isAdministrator) {
      openNewTab(profileId, folder);
      return;
    }
    const profile = resolveProfile(profileId);
    if (!profile) return;
    if (!nativeHost) {
      setNotice(t("Administrator windows open in the desktop app"));
      return;
    }
    openAsAdministrator(profile.id, folder ?? currentFolder(), preferencesRef.current)
      .catch((error) => setNotice(String(error)));
  }, [currentFolder, nativeHost, openNewTab, resolveProfile]);

  // A second launch (Explorer's "Open in Shelduck") lands here as a new tab.
  const openNewTabRef = useRef(openNewTab);
  openNewTabRef.current = openNewTab;
  useEffect(() => {
    if (!nativeHost) return;
    const stop = listen<string | null>("open-tab", (event) => openNewTabRef.current(undefined, event.payload ?? undefined));
    return () => void stop.then((unlisten) => unlisten());
  }, [nativeHost]);
  // "Run as administrator" when UAC is off: this window is elevated already.
  useEffect(() => {
    if (!nativeHost) return;
    const stop = listen<{ profileId?: string | null; folder?: string | null }>("open-request", (event) => openNewTabRef.current(event.payload.profileId ?? undefined, event.payload.folder ?? undefined));
    return () => void stop.then((unlisten) => unlisten());
  }, [nativeHost]);

  /** The column the tab list goes in when tabs are on the side. */
  const [sidebar, setSidebar] = useState<HTMLElement | null>(null);

  /** Typing in every tab of the window, on top of a tab's own "every pane". Not saved. */
  const [broadcastAll, setBroadcastAll] = useState(false);
  const broadcastAllRef = useRef(broadcastAll);
  broadcastAllRef.current = broadcastAll;

  /** Broadcast input: what is typed in one pane of the tab, or of the window, also goes to the others. */
  const broadcastInput = useCallback((tabId: string, paneId: string, data: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const panes = broadcastAllRef.current ? tabsRef.current.flatMap((candidate) => candidate.panes) : tab?.broadcast ? tab.panes : [];
    for (const pane of panes) {
      if (pane.id !== paneId) getPane(pane.id)?.write(data);
    }
  }, []);

  const toggleBroadcastAll = useCallback(() => {
    const on = !broadcastAllRef.current;
    setBroadcastAll(on);
    setNotice(on ? t("Typing goes to every tab of this window") : t("Typing goes to one tab again"));
  }, []);

  const toggleBroadcast = useCallback((tabId?: string) => {
    const id = tabId ?? activeTabIdRef.current;
    const tab = tabsRef.current.find((candidate) => candidate.id === id);
    if (!tab) return;
    const broadcast = !tab.broadcast;
    setTabs((current) => current.map((candidate) => candidate.id === id ? { ...candidate, broadcast } : candidate));
    setNotice(broadcast
      ? tab.panes.length > 1 ? t("Typing goes to all {count} panes", { count: tab.panes.length }) : t("Typing will go to every pane you open in this tab")
      : t("Typing goes to one pane again"));
  }, []);

  const [watcher] = useState(() => new TabWatcher((tabId, watch) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    setTabs((current) => current.map((candidate) => candidate.id === tabId ? { ...candidate, watch: undefined } : candidate));
    const message = watch === "output"
      ? t("{tab} printed something", { tab: tabTitle(tab) })
      : t("{tab} has been quiet for {seconds} s", { tab: tabTitle(tab), seconds: SILENCE_SECONDS });
    if (tabUnseen(tabId)) notify(message, "Shelduck");
    else setNotice(message);
  }, (tabId) => !tabUnseen(tabId)));

  /** Watches a tab for output or for silence, or stops watching it. */
  const watchTab = useCallback((tabId: string, watch?: TabWatch) => {
    if (watch) watcher.start(tabId, watch);
    else watcher.stop(tabId);
    setTabs((current) => current.map((candidate) => candidate.id === tabId ? { ...candidate, watch } : candidate));
    setNotice(watch === "output" ? t("You'll be told when this tab prints something")
      : watch === "silence" ? t("You'll be told once this tab has been quiet for {seconds} s", { seconds: SILENCE_SECONDS })
      : t("Not watching this tab any more"));
  }, [watcher]);

  /** Opens a tab for each console Windows handed over since the last look. */
  const openHandoffs = useCallback(async () => {
    // Until the workspace exists, hydration takes them.
    if (!hydratedRef.current) return;
    const handoffs = await invoke<HandoffInfo[]>("take_handoffs").catch(() => []);
    const profile = resolveProfile();
    if (!profile || handoffs.length === 0) return;
    const opened = handoffs.map((handoff) => makeHandoffTab(profile, handoff));
    setTabs((current) => [...current, ...opened]);
    setActiveTabId(opened.at(-1)!.id);
  }, [resolveProfile]);

  const openHandoffsRef = useRef(openHandoffs);
  openHandoffsRef.current = openHandoffs;
  useEffect(() => {
    if (!nativeHost) return;
    const stop = listen("handoff", () => void openHandoffsRef.current());
    return () => void stop.then((unlisten) => unlisten());
  }, [nativeHost]);

  useEffect(() => {
    const request = administratorLaunch();
    const launch: Promise<Launch> = request
      ? Promise.resolve({ folder: request.folder ?? undefined, profileId: request.profileId ?? undefined, forHandoff: false, handoffs: [] })
      : nativeHost && isTabsWindow
      // A window opened later can still take a console Windows handed over.
      ? invoke<HandoffInfo[]>("take_handoffs").catch(() => []).then((handoffs): Launch => ({ forHandoff: handoffs.length > 0, handoffs }))
      : nativeHost && !isQuickTerminal
      ? Promise.all([
        invoke<string | null>("launch_folder").catch(() => null),
        invoke<boolean>("launched_for_handoff").catch(() => false),
        invoke<HandoffInfo[]>("take_handoffs").catch(() => []),
      ]).then(([folder, forHandoff, handoffs]) => ({ folder: folder ?? undefined, forHandoff, handoffs }))
      : Promise.resolve({ forHandoff: false, handoffs: [] });
    splash.advance("shells", t("Finding your shells"));
    void Promise.all([detectProfiles(), launch])
      .then(async ([detected, started]) => {
        const own = await windowTabs(detected);
        hydrateWorkspace(detected, { ...started, ...own, folder: own.folder ?? started.folder });
      })
      .catch(() => hydrateWorkspace([]))
      // A console that arrived while the workspace was loading.
      .then(() => openHandoffsRef.current());
  }, [hydrateWorkspace, nativeHost]);

  /**
   * The tabs this window opens with, when they aren't the main session: a tab moved into
   * a new window, or the other windows saved at exit, which the main window opens again.
   */
  const windowTabs = useCallback(async (detected: TerminalProfile[]): Promise<Pick<Launch, "restored" | "folder">> => {
    if (isTabsWindow) {
      const transfer = transferId ? await invoke<TabTransfer | WindowTransfer | LaunchTransfer | null>("take_transfer", { id: transferId }).catch(() => null) : null;
      if (transfer?.kind === "tab") return { restored: { tabs: [tabFromTransfer(transfer.tab)], activeTabId: transfer.tab.id } };
      if (transfer?.kind === "window") {
        const restored = restoreSnapshot(transfer.snapshot, detected);
        return { restored: preferencesRef.current.restoreScreens ? await withScreens(restored) : restored };
      }
      if (transfer?.kind === "launch") return { restored: null, folder: transfer.folder ?? undefined };
      return { restored: null };
    }
    // A workspace chosen for startup wins over the last session.
    const startup = savesSession && preferencesRef.current.startupWorkspace
      ? loadWorkspaces().find((workspace) => workspace.id === preferencesRef.current.startupWorkspace)
      : undefined;
    if (startup) return { restored: openWorkspace(startup, detected) };
    if (!savesSession || !preferencesRef.current.restoreSession) return {};
    const screens = preferencesRef.current.restoreScreens ? withScreens : <T,>(restored: T) => Promise.resolve(restored);
    if (!nativeHost) return { restored: await screens(loadSession(detected)) };
    const others = takeWindowSessions();
    const own = loadSession(detected);
    // With no tabs of its own, the main window takes the first saved window's.
    const first = own ?? (others.length ? restoreSnapshot(others.shift(), detected) : null);
    if (others.length) void invoke("restore_windows", { snapshots: others.map((snapshot): WindowTransfer => ({ kind: "window", snapshot })) }).catch(() => undefined);
    return { restored: await screens(first) };
  }, [nativeHost]);

  /** Moves a tab, its shells still running, to the window under the pointer or a new one. */
  const moveTabOut = useCallback(async (tabId: string, newWindow: boolean) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const live = tabsRef.current.filter((candidate) => !closingRef.current.has(candidate.id));
    // A window's only tab is the window: dragging it out would only move the window.
    if (!nativeHost || !tab || (newWindow && live.length <= 1)) return;
    const panes = await Promise.all(tab.panes.map(async (pane) => ({
      ...pane,
      handoffId: undefined,
      moved: await getPane(pane.id)?.detach() ?? { screen: "" },
    })));
    const transfer: TabTransfer = {
      kind: "tab",
      tab: { id: tab.id, title: tab.title, customTitle: tab.customTitle, color: tab.color, pinned: tab.pinned, layout: tab.layout, activePaneId: tab.activePaneId, panes },
    };
    try {
      await invoke("move_tab", { transfer, newWindow });
    } catch (error) {
      tab.panes.forEach((pane) => getPane(pane.id)?.undoDetach());
      setNotice(t("The tab couldn't be moved: {error}", { error: String(error) }));
      return;
    }
    removeTabsRef.current([tabId], false);
  }, [nativeHost]);

  const tearOffTab = useCallback((tabId: string) => {
    void invoke<boolean>("window_under_cursor")
      .then((overAnother) => moveTabOut(tabId, !overAnother))
      .catch(() => undefined);
  }, [moveTabOut]);

  // A tab dragged here from another window.
  useEffect(() => {
    if (!nativeHost || isQuickTerminal) return;
    const stop = listen<string>("tab-arrived", (event) => {
      void invoke<TabTransfer | null>("take_transfer", { id: event.payload }).then((transfer) => {
        if (transfer?.kind !== "tab") return;
        const tab = tabFromTransfer(transfer.tab);
        setTabs((current) => [...current, tab]);
        setActiveTabId(tab.id);
      }).catch(() => undefined);
    });
    return () => void stop.then((unlisten) => unlisten());
  }, [nativeHost]);

  const [defaultTerminal, setDefaultTerminal] = useState<DefaultTerminal | null>(null);
  // Both belong to the main window: admin windows and the quick terminal leave them alone.
  const changeDefaultTerminal = useCallback((enabled: boolean | null) => {
    if (!nativeHost || isAdministrator || isQuickTerminal) return;
    invoke<DefaultTerminal>("default_terminal", { enabled })
      .then(setDefaultTerminal)
      .catch((error) => setNotice(String(error)));
  }, [nativeHost]);
  useEffect(() => changeDefaultTerminal(null), [changeDefaultTerminal]);

  const [launchers, setLaunchers] = useState<Launchers | null>(null);
  useEffect(() => {
    if (!nativeHost || isAdministrator || isQuickTerminal) return;
    invoke<Launchers>("sync_launchers", { explorerMenu: preferences.explorerMenu, command: preferences.pathCommand, windowsTerminal: preferences.windowsTerminalProfile })
      .then(setLaunchers)
      .catch((error) => setNotice(String(error)));
  }, [nativeHost, preferences.explorerMenu, preferences.pathCommand, preferences.windowsTerminalProfile]);

  // The main window owns the quick terminal's shortcut, so there's one, whichever window changed it.
  const [quickTerminalProblem, setQuickTerminalProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!nativeHost || isAdministrator || isQuickTerminal) return;
    invoke("set_quick_terminal", { enabled: preferences.quickTerminal, shortcut: preferences.quickTerminalShortcut, height: preferences.quickTerminalHeight, keepRunning: preferences.quickTerminalKeepRunning })
      .then(() => setQuickTerminalProblem(null))
      .catch((error: unknown) => setQuickTerminalProblem(String(error)));
  }, [nativeHost, preferences.quickTerminal, preferences.quickTerminalShortcut, preferences.quickTerminalHeight, preferences.quickTerminalKeepRunning]);

  // Settings sync through a file (sync.ts). The main window reads and writes it; the
  // others get the changes through local storage, as with any setting.
  const syncsSettings = nativeHost && savesSession && !isTabsWindow;
  const syncRef = useRef(loadSyncState());
  // Nothing is written to a file before it has been read once: its settings may be newer.
  const readSyncFileRef = useRef<string | null>(null);
  const [syncProblem, setSyncProblem] = useState<string | null>(null);
  const writeSettings = useCallback(async (path: string, settings: AppearancePreferences) => {
    const savedAt = Date.now();
    try {
      const modified = await invoke<number>("write_sync_file", { path, contents: syncDocument(settings, savedAt) });
      syncRef.current = { savedAt, digest: digestOf(settings), modified };
      saveSyncState(syncRef.current);
      setSyncProblem(null);
    } catch (error) {
      setSyncProblem(String(error));
    }
  }, []);
  const pullSettings = useCallback(async () => {
    const path = preferencesRef.current.syncFile;
    if (!path) return;
    try {
      const file = await invoke<{ contents: string; modified: number } | null>("read_sync_file", { path });
      readSyncFileRef.current = path;
      if (!file) {
        // A new file: this PC's settings go in it.
        await writeSettings(path, preferencesRef.current);
        return;
      }
      const document = readSyncDocument(file.contents);
      if (!document) {
        setSyncProblem(t("This file isn't a Shelduck settings file."));
        return;
      }
      setSyncProblem(null);
      syncRef.current = { ...syncRef.current, modified: file.modified };
      if (document.savedAt <= syncRef.current.savedAt) return;
      const applied = applySynced(preferencesRef.current, document.preferences);
      syncRef.current = { savedAt: document.savedAt, digest: digestOf(applied), modified: file.modified };
      saveSyncState(syncRef.current);
      setPreferences(applied);
    } catch (error) {
      setSyncProblem(String(error));
    }
  }, [writeSettings]);
  useEffect(() => {
    if (!syncsSettings || !preferences.syncFile) return;
    const path = preferences.syncFile;
    void pullSettings();
    const timer = window.setInterval(() => {
      void invoke<number | null>("sync_file_modified", { path }).then((modified) => {
        if (modified && modified !== syncRef.current.modified) void pullSettings();
      }).catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [preferences.syncFile, pullSettings, syncsSettings]);
  useEffect(() => {
    if (!syncsSettings || !preferences.syncFile || readSyncFileRef.current !== preferences.syncFile) return;
    if (digestOf(preferences) === syncRef.current.digest) return;
    const path = preferences.syncFile;
    const timer = window.setTimeout(() => void writeSettings(path, preferences), 1500);
    return () => window.clearTimeout(timer);
  }, [preferences, syncsSettings, writeSettings]);
  // The settings as a JSON file (settingsFile.ts), kept in step with this window both ways.
  // While the file has a mistake, it's left alone and the settings in use stay.
  const settingsFileRef = useRef<{ path: string; modified: number; text: string; broken: boolean } | null>(null);
  const [settingsFile, setSettingsFile] = useState<{ path: string; problem: string | null } | null>(null);
  const readSettingsFileNow = useCallback(async () => {
    const known = settingsFileRef.current;
    if (!known) return;
    const file = await invoke<{ contents: string; modified: number } | null>("read_sync_file", { path: known.path }).catch(() => null);
    if (!file) {
      const text = settingsFileText(preferencesRef.current);
      const modified = await invoke<number>("write_sync_file", { path: known.path, contents: text }).catch(() => 0);
      settingsFileRef.current = { ...known, modified, text, broken: false };
      return;
    }
    const read = readSettingsFile(file.contents, preferencesRef.current);
    settingsFileRef.current = { ...known, modified: file.modified, text: file.contents, broken: "error" in read };
    setSettingsFile({ path: known.path, problem: "error" in read ? read.error : null });
    if ("preferences" in read && differs(read.preferences, preferencesRef.current)) setPreferences(read.preferences);
  }, []);
  useEffect(() => {
    if (!syncsSettings) return;
    let stopped = false;
    let timer = 0;
    void invoke<string | null>("settings_file_path").then((path) => {
      if (!path || stopped) return;
      settingsFileRef.current = { path, modified: 0, text: "", broken: false };
      setSettingsFile({ path, problem: null });
      void readSettingsFileNow();
      timer = window.setInterval(() => {
        void invoke<number | null>("sync_file_modified", { path }).then((modified) => {
          if (modified && modified !== settingsFileRef.current?.modified) void readSettingsFileNow();
        }).catch(() => undefined);
      }, 2_000);
    }).catch(() => undefined);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [readSettingsFileNow, syncsSettings]);
  useEffect(() => {
    const known = settingsFileRef.current;
    if (!known || known.broken || !known.modified) return;
    const text = settingsFileText(preferences);
    if (text === known.text) return;
    const timer = window.setTimeout(() => {
      void invoke<number>("write_sync_file", { path: known.path, contents: text }).then((modified) => {
        settingsFileRef.current = { ...known, modified, text };
      }).catch(() => undefined);
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [preferences]);
  // The account signed in here, and settings kept in step through it. Like the sync file,
  // the main window does it; the newest settings win.
  const [account, setAccount] = useState(loadAccount);
  // Whether this account runs the service, and its picture, as the service says today.
  useEffect(() => {
    if (!account || !savesSession || isTabsWindow) return;
    service<{ login: string; avatarUrl: string; admin?: boolean }>("GET", "/account", { token: account.token })
      .then((answer) => {
        if (answer.admin === account.admin && answer.avatarUrl === account.avatarUrl) return;
        const next = { ...account, avatarUrl: answer.avatarUrl, admin: answer.admin === true };
        saveAccount(next);
        setAccount(next);
      })
      .catch(() => undefined);
  }, [account]);
  const changeAccount = useCallback((next: Account | null) => {
    saveAccount(next);
    setAccount(next);
    if (!next) setPreferences((current) => current.cloudSync ? { ...current, cloudSync: false } : current);
  }, []);
  const cloudRef = useRef<{ savedAt: number; digest: string; pulled: boolean }>({ savedAt: 0, digest: "", pulled: false });
  const [cloudProblem, setCloudProblem] = useState<string | null>(null);
  const cloudFailed = useCallback((error: unknown) => {
    if (error instanceof ServiceError && error.status === 401) {
      changeAccount(null);
      setNotice(t("Signed out: the session ended. Sign in again in Settings."));
      return;
    }
    setCloudProblem(error instanceof Error ? t(error.message) : String(error));
  }, [changeAccount]);
  const cloudOn = syncsSettings && Boolean(account) && preferences.cloudSync;
  useEffect(() => {
    if (!cloudOn || !account) {
      cloudRef.current.pulled = false;
      return;
    }
    const pull = () => service<{ settings: Record<string, unknown> | null; savedAt: number }>("GET", "/settings", { token: account.token })
      .then(({ settings, savedAt }) => {
        setCloudProblem(null);
        cloudRef.current.pulled = true;
        if (!settings || savedAt <= cloudRef.current.savedAt) return;
        const applied = applySynced(preferencesRef.current, settings);
        cloudRef.current = { savedAt, digest: digestOf(applied), pulled: true };
        setPreferences(applied);
      })
      .catch(cloudFailed);
    void pull();
    const timer = window.setInterval(() => void pull(), 60_000);
    return () => window.clearInterval(timer);
  }, [account, cloudFailed, cloudOn]);
  useEffect(() => {
    if (!cloudOn || !account || !cloudRef.current.pulled || digestOf(preferences) === cloudRef.current.digest) return;
    const timer = window.setTimeout(() => {
      const savedAt = Date.now();
      service("PUT", "/settings", { token: account.token, body: { settings: syncedPart(preferences), savedAt } })
        .then(() => {
          cloudRef.current = { savedAt, digest: digestOf(preferences), pulled: true };
          setCloudProblem(null);
        })
        .catch(cloudFailed);
    }, 3_000);
    return () => window.clearTimeout(timer);
  }, [account, cloudFailed, cloudOn, preferences]);

  // Usage counts, for those who said yes: what's on, once a day, never what's done.
  useEffect(() => {
    if (!syncsSettings || preferences.usageReports !== "yes") return;
    const features = [
      preferences.tabPosition === "side" && "sideTabs",
      preferences.tabDensity === "compact" && "compactTabs",
      preferences.backgroundMode === "image" && "backgroundImage",
      preferences.quickTerminal && "quickTerminal",
      preferences.keepHistory && "history",
      preferences.cloudSync && "cloudSync",
      preferences.syncFile && "fileSync",
      preferences.screenReaderMode && "screenReader",
      preferences.highlights.length > 0 && "highlights",
      preferences.savedCommands.length > 0 && "savedCommands",
      preferences.customThemes.length > 0 && "customThemes",
      workspacesRef.current.length > 0 && "workspaces",
      tabsRef.current.some((tab) => tab.group) && "tabGroups",
    ].filter((feature): feature is string => typeof feature === "string");
    const timer = window.setTimeout(() => void sendUsage({ version, os: platform, arch, language: language(), features }), 60_000);
    return () => window.clearTimeout(timer);
  }, [preferences.usageReports, syncsSettings]);

  // Extensions: what they add to the settings is added once, at install; plugins run in
  // workers of their own (plugins.ts) for as long as this window is open.
  const [extensions, setExtensions] = useState(loadInstalled);
  const changeExtensions = useCallback((update: (current: InstalledExtension[]) => InstalledExtension[]) => {
    setExtensions((current) => {
      const next = update(current);
      saveInstalled(next);
      return next;
    });
  }, []);
  const pluginsRef = useRef(new Map<string, RunningPlugin>());
  const [pluginCommands, setPluginCommands] = useState<ReadonlyMap<string, Array<{ id: string; label: string }>>>(new Map());
  const [pluginLogs, setPluginLogs] = useState<ReadonlyMap<string, string[]>>(new Map());
  const runsPlugins = savesSession && !isTabsWindow;
  useEffect(() => {
    if (!runsPlugins) return;
    const bridge: PluginBridge = {
      addCommand: (pluginId, id, label) => setPluginCommands((current) => {
        const own = (current.get(pluginId) ?? []).filter((command) => command.id !== id);
        return new Map(current).set(pluginId, [...own, { id, label }].slice(0, 50));
      }),
      send: (text) => getPane(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)?.activePaneId)?.write(text),
      notify: (title, body) => notify(title, body),
      copy: (text) => void navigator.clipboard?.writeText(text).catch(() => undefined),
      log: (pluginId, text) => setPluginLogs((current) => new Map(current).set(pluginId, [...(current.get(pluginId) ?? []), text].slice(-50))),
    };
    const running = pluginsRef.current;
    for (const extension of extensions) {
      if (!extension.enabled || !extension.package.plugin) continue;
      const plugin = startPlugin(extension, bridge);
      if (plugin) running.set(extension.id, plugin);
    }
    return () => {
      for (const plugin of running.values()) plugin.stop();
      running.clear();
      setPluginCommands(new Map());
    };
  }, [extensions, runsPlugins]);
  const installExtension = useCallback((extension: ExtensionPackage, author: string) => {
    setPreferences((current) => withExtension(current, extension));
    changeExtensions((current) => [
      ...current.filter((item) => item.id !== extension.id),
      { id: extension.id, name: extension.name, version: extension.version, author, description: extension.description, enabled: true, permissions: permissionsOf(extension), package: extension },
    ]);
  }, [changeExtensions]);
  const uninstallExtension = useCallback((id: string) => {
    setPreferences((current) => withoutExtension(current, id));
    changeExtensions((current) => current.filter((item) => item.id !== id));
    forgetPluginStorage(id);
    setPluginLogs((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, [changeExtensions]);
  const toggleExtension = useCallback((id: string, enabled: boolean) => {
    changeExtensions((current) => current.map((item) => item.id === id ? { ...item, enabled } : item));
  }, [changeExtensions]);

  // The question about usage counts, once, a little after the start rather than in the way of it.
  const [askingUsage, setAskingUsage] = useState(false);
  useEffect(() => {
    if (!syncsSettings || preferences.usageReports !== "ask") return;
    const timer = window.setTimeout(() => setAskingUsage(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [preferences.usageReports, syncsSettings]);

  const openSettingsFile = useCallback(() => {
    const path = settingsFileRef.current?.path;
    if (path) openPath(path, undefined, undefined, preferencesRef.current).catch((error: unknown) => setNotice(String(error)));
  }, []);

  const chooseSyncFile = useCallback(async () => {
    const path = await invoke<string | null>("choose_sync_file").catch(() => null);
    if (!path) return;
    // The file's settings, if it has some, win over this PC's: that's how a second PC joins.
    syncRef.current = { savedAt: 0, digest: "", modified: 0 };
    readSyncFileRef.current = null;
    if (path === preferencesRef.current.syncFile) void pullSettings();
    else setPreferences((current) => ({ ...current, syncFile: path }));
  }, [pullSettings]);

  // Settings changed in the other window (main or quick) apply here too.
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (event.key && isPreferencesKey(event.key)) setPreferences(loadPreferences());
      if (event.key && isAccountKey(event.key)) setAccount(loadAccount());
    };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);

  // The quick terminal slides down when shown and back up before it hides.
  const [quickMotion, setQuickMotion] = useState<"in" | "out">("in");
  const hidingQuickRef = useRef(false);
  const hideQuickTerminal = useCallback(() => {
    if (hidingQuickRef.current) return;
    hidingQuickRef.current = true;
    setQuickMotion("out");
    const instant = preferencesRef.current.animationLevel === "off";
    window.setTimeout(() => {
      void invoke("hide_quick_terminal").finally(() => { hidingQuickRef.current = false; });
    }, instant ? 0 : 170);
  }, []);
  useEffect(() => {
    if (!nativeHost || !isQuickTerminal) return;
    const stops = [
      listen("quick-terminal-show", () => {
        hidingQuickRef.current = false;
        setQuickMotion("in");
        requestAnimationFrame(() => getPane(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)?.activePaneId)?.focus());
      }),
      listen("quick-terminal-hide", hideQuickTerminal),
      getCurrentWindow().onFocusChanged(({ payload: focused }) => {
        if (!focused && preferencesRef.current.quickTerminalHideOnBlur) hideQuickTerminal();
      }),
    ];
    return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
  }, [hideQuickTerminal, nativeHost]);

  const removeTabs = useCallback((ids: string[], remember = true) => {
    const closingIds = closingRef.current;
    const remove = new Set(ids.filter((id) => !closingIds.has(id)));
    if (remove.size === 0) return;
    const current = tabsRef.current;
    if (remember) {
      for (const tab of current.filter((candidate) => remove.has(candidate.id))) {
        closedTabsRef.current.push({
          title: tabTitle(tab),
          snapshot: snapshotOf([tab], tab.id, { commands: true }),
          screens: paneIds(tab.layout).map((id) => getPane(id)?.screen() ?? ""),
          closedAt: Date.now(),
        });
      }
      closedTabsRef.current.splice(0, Math.max(0, closedTabsRef.current.length - MAX_CLOSED_TABS));
    }
    const live = current.filter((tab) => !closingIds.has(tab.id) && !remove.has(tab.id));
    if (live.length === 0) {
      if (nativeHost && !isQuickTerminal) {
        closeWindow();
        return;
      }
      // The quick terminal hides with a fresh tab for next time, and the browser
      // preview has no window to close: both keep one tab open.
      if (isQuickTerminal) hideQuickTerminal();
      const profile = resolveProfile();
      if (profile) {
        const replacement = makeTab(profile);
        live.push(replacement);
        setTabs((latest) => [...latest, replacement]);
      }
    }
    if (remove.has(activeTabIdRef.current) || closingIds.has(activeTabIdRef.current)) {
      const index = current.findIndex((tab) => tab.id === activeTabIdRef.current);
      const isLive = (tab: TerminalTab) => live.includes(tab);
      const neighbor = current.slice(index + 1).find(isLive) ?? current.slice(0, Math.max(index, 0)).reverse().find(isLive) ?? live[0];
      if (neighbor) setActiveTabId(neighbor.id);
    }

    remove.forEach((id) => closingIds.add(id));
    setClosing(new Set(closingIds));
    const finish = () => {
      setTabs((latest) => latest.filter((tab) => !remove.has(tab.id)));
      setProgress((current) => [...remove].some((id) => current.has(id)) ? new Map([...current].filter(([id]) => !remove.has(id))) : current);
      remove.forEach((id) => closingIds.delete(id));
      setClosing(new Set(closingIds));
    };
    if (preferencesRef.current.animationLevel === "off") finish();
    else window.setTimeout(finish, TAB_CLOSE_MS);
  }, [closeWindow, hideQuickTerminal, nativeHost, resolveProfile]);
  removeTabsRef.current = removeTabs;

  /** The tab closed last, its shells started again under what they showed. */
  const reopenClosedTab = useCallback(() => {
    const closed = closedTabsRef.current.pop();
    const tab = closed && restoreSnapshot(closed.snapshot, profilesRef.current)?.tabs[0];
    if (!closed || !tab) return setNotice(t("No closed tab to open again"));
    paneIds(tab.layout).forEach((id, index) => {
      const pane = tab.panes.find((candidate) => candidate.id === id);
      const screen = closed.screens[index];
      if (pane && screen) pane.screen = screen + restoredLine(closed.closedAt);
    });
    setTabs((current) => pinnedFirst([...current, tab]));
    setActiveTabId(tab.id);
  }, []);

  const closeTab = useCallback((id: string) => {
    if (tabsRef.current.find((tab) => tab.id === id)?.pinned) {
      setNotice(t("Unpin this tab to close it"));
      return;
    }
    removeTabs([id]);
  }, [removeTabs]);

  const togglePin = useCallback((id: string) => {
    const pinned = !tabsRef.current.find((tab) => tab.id === id)?.pinned;
    setTabs((current) => pinnedFirst(current.map((tab) => tab.id === id ? { ...tab, pinned: pinned || undefined } : tab)));
    setNotice(pinned ? t("Pinned: this tab stays open until you unpin it") : t("Unpinned"));
  }, []);

  const moveTab = useCallback((fromId: string, toId: string) => {
    setTabs((current) => {
      const from = current.findIndex((tab) => tab.id === fromId);
      const to = current.findIndex((tab) => tab.id === toId);
      if (from < 0 || to < 0 || from === to) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      if (!moved) return current;
      // Dropped among a group's tabs, it joins the group; among loose tabs, it leaves its own.
      const target = current[to]!;
      next.splice(to, 0, moved.pinned || target.pinned ? moved : { ...moved, group: target.group });
      // A tab dragged across the line between pinned and unpinned tabs stays on its side.
      return arrangeTabs(pinnedFirst(next));
    });
  }, []);

  // Whatever added or moved tabs, a group's tabs stay together.
  useEffect(() => {
    const arranged = arrangeTabs(tabs);
    if (arranged.some((tab, index) => tab !== tabs[index])) setTabs(arranged);
  }, [tabs]);

  const groupTab = useCallback((tabId: string) => {
    setConfirmation({
      title: t("New tab group"),
      body: t("Its tabs sit together in the list under this name, and fold away when you click it."),
      action: t("Create"),
      inputs: [{ label: t("Name"), value: "", maxLength: 40 }],
      run: ([name = ""]) => setTabs((current) => joinGroup(current, tabId, newGroup(name, current))),
    });
  }, []);
  const renameGroup = useCallback((groupId: string) => {
    const group = tabsRef.current.find((tab) => tab.group?.id === groupId)?.group;
    if (!group) return;
    setConfirmation({
      title: t("Rename group"),
      body: t("Shown above its tabs in the list."),
      action: t("Rename"),
      inputs: [{ label: t("Name"), value: group.name, maxLength: 40 }],
      run: ([name = ""]) => setTabs((current) => updateGroup(current, groupId, { name })),
    });
  }, []);
  const toggleGroup = useCallback((groupId: string) => {
    setTabs((current) => {
      const folded = current.find((tab) => tab.group?.id === groupId)?.group?.folded;
      return updateGroup(current, groupId, { folded: !folded });
    });
  }, []);

  const shiftActiveTab = useCallback((delta: -1 | 1) => {
    const id = activeTabIdRef.current;
    if (id) setTabs((current) => shiftTab(current, id, delta));
  }, []);

  const cycleTab = useCallback((delta: number) => {
    const open = tabsRef.current.filter((tab) => !closingRef.current.has(tab.id));
    if (open.length < 2) return;
    const index = open.findIndex((tab) => tab.id === activeTabIdRef.current);
    const next = open[(index + delta + open.length) % open.length];
    if (next) setActiveTabId(next.id);
  }, []);

  const setActivePane = useCallback((tabId: string, paneId: string) => {
    // Another pane taking the focus ends a zoom, as in Windows Terminal.
    setTabs((current) => current.map((tab) => tab.id === tabId && tab.activePaneId !== paneId ? { ...tab, activePaneId: paneId, zoomedPaneId: undefined } : tab));
    setActiveTabId(tabId);
  }, []);

  /** Types a saved command into the pane in front, each line followed by Enter, once its blanks are filled in. */
  const runSavedCommand = useCallback((saved: SavedCommand) => {
    const type = (command: string) => {
      const pane = getPane(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)?.activePaneId);
      pane?.write(commandInput(command));
      pane?.focus();
    };
    const blanks = blanksIn(saved.command);
    if (!blanks.length) return type(saved.command);
    const last = lastBlankValues(saved.id);
    setConfirmation({
      title: savedCommandLabel(saved),
      body: t("Fill in the blanks, and it runs in the pane in front."),
      action: t("Run"),
      inputs: blanks.map((name) => ({ label: name, value: last[name] ?? "", maxLength: 500 })),
      run: (values) => {
        const filled = Object.fromEntries(blanks.map((name, index) => [name, values[index]!]));
        rememberBlankValues(saved.id, filled);
        type(fillBlanks(saved.command, filled));
      },
    });
  }, []);

  /** The pane in front fills its tab, or gives the room back. */
  const togglePaneZoom = useCallback(() => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    if (!tab || tab.panes.length < 2) return;
    setTabs((current) => current.map((candidate) => candidate.id === tab.id ? { ...candidate, zoomedPaneId: candidate.zoomedPaneId ? undefined : candidate.activePaneId } : candidate));
  }, []);

  const setPaneTitle = useCallback((tabId: string, pane: TerminalPaneModel, title: string) => {
    const clean = cleanTitle(title, pane.profile);
    setTabs((current) => current.map((tab) => {
      if (tab.id !== tabId) return tab;
      const panes = tab.panes.some((candidate) => candidate.id === pane.id && candidate.title !== clean)
        ? tab.panes.map((candidate) => candidate.id === pane.id ? { ...candidate, title: clean } : candidate)
        : tab.panes;
      const title = tab.activePaneId === pane.id ? clean : tab.title;
      return panes === tab.panes && title === tab.title ? tab : { ...tab, panes, title };
    }));
  }, []);

  const [recentFolders, setRecentFolders] = useState(loadRecentFolders);
  const setPaneFolder = useCallback((tabId: string, paneId: string, cwd: string) => {
    const previous = tabsRef.current.find((tab) => tab.id === tabId)?.panes.find((pane) => pane.id === paneId)?.cwd;
    if (previous !== cwd) offerWorkspace(cwd, previous);
    setTabs((current) => current.map((tab) => tab.id !== tabId || !tab.panes.some((pane) => pane.id === paneId && pane.cwd !== cwd)
      ? tab
      : { ...tab, panes: tab.panes.map((pane) => pane.id === paneId ? { ...pane, cwd } : pane) }));
    setRecentFolders((current) => {
      const next = rememberFolder(current, cwd);
      if (next[0] !== current[0] || next.length !== current.length) saveRecentFolders(next);
      return next;
    });
  }, [offerWorkspace]);

  /** Saves what the pane in front shows, or its last command's output, to a file. */
  /** Saves the pane in front to a file: all it shows, its last command's output, or all of it as a web page with its colors. */
  const saveOutput = useCallback((what: "all" | "last" | "html") => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const pane = getPane(tab?.activePaneId);
    if (!pane || (what === "last" && pane.lastOutput() === undefined)) {
      setNotice(what === "last" ? t("No command output to save yet") : t("Nothing to save"));
      return;
    }
    if (!nativeHost) {
      setNotice(t("Output saves from the desktop app"));
      return;
    }
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "h");
    const name = `${tab ? tabTitle(tab) : "Shelduck"} ${stamp}`;
    const contents = what === "last" ? pane.lastOutput()! : what === "html" ? pane.html(name) : pane.text();
    void invoke<string | null>("save_text_file", { name, contents, html: what === "html" })
      .then((path) => { if (path) setNotice(t("Saved to {name}", { name: folderParts(path).name })); })
      .catch((error: unknown) => setNotice(String(error)));
  }, [nativeHost]);

  /** The text of the pane in front, bigger or smaller (0 resets it), the others as they are. */
  const zoomPane = useCallback((delta: number, paneId?: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const target = paneId ?? tab?.activePaneId;
    if (!tab || !target) return;
    setTabs((current) => current.map((candidate) => candidate.id !== tab.id ? candidate : {
      ...candidate,
      panes: candidate.panes.map((pane) => {
        if (pane.id !== target) return pane;
        const fontDelta = delta === 0 ? 0 : Math.min(16, Math.max(-8, (pane.fontDelta ?? 0) + delta));
        return { ...pane, fontDelta: fontDelta || undefined };
      }),
    }));
  }, []);

  const toggleReadOnly = useCallback(() => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const pane = tab?.panes.find((candidate) => candidate.id === tab.activePaneId);
    if (!tab || !pane) return;
    const readOnly = !pane.readOnly;
    setTabs((current) => current.map((candidate) => candidate.id !== tab.id ? candidate : {
      ...candidate,
      panes: candidate.panes.map((other) => other.id === pane.id ? { ...other, readOnly: readOnly || undefined } : other),
    }));
    setNotice(readOnly ? t("Read-only: what you type won't reach this shell") : t("This pane takes your keys again"));
  }, []);

  /** The folder the shell in front is in, in File Explorer. */
  const openPaneFolder = useCallback(() => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const folder = tab?.panes.find((pane) => pane.id === tab.activePaneId)?.cwd;
    if (!folder) return setNotice(t("This shell hasn't said which folder it's in"));
    if (!nativeHost) return setNotice(t("Folders open from the desktop app"));
    void invoke("open_path", { path: folder, line: null, column: null, opener: "default", command: "" }).catch((error: unknown) => setNotice(String(error)));
  }, [nativeHost]);

  /** Panes writing a log, by id. */
  const [logging, setLogging] = useState<ReadonlySet<string>>(() => new Set());
  const paneLogged = useCallback((paneId: string, path: string | null) => {
    setLogging((current) => {
      const next = new Set(current);
      if (path) next.add(paneId);
      else next.delete(paneId);
      return next;
    });
    setNotice(path ? t("Logging to {name}", { name: folderParts(path).name }) : t("Stopped logging"));
  }, []);

  /** Starts logging the pane in front to a file the user picks, or stops. */
  const toggleLog = useCallback(() => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const pane = getPane(tab?.activePaneId);
    if (!pane) return;
    if (pane.logging()) return pane.stopLog();
    if (!nativeHost) {
      setNotice(t("Logs are written from the desktop app"));
      return;
    }
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "h");
    pane.startLog(`${tab ? tabTitle(tab) : "Shelduck"} ${stamp}`);
  }, [nativeHost]);

  /** Panes being recorded, by id. */
  const [recording, setRecording] = useState<ReadonlySet<string>>(() => new Set());
  const paneRecorded = useCallback((paneId: string, path: string | null) => {
    setRecording((current) => {
      const next = new Set(current);
      if (path) next.add(paneId);
      else next.delete(paneId);
      return next;
    });
    setNotice(path ? t("Recording to {name}", { name: folderParts(path).name }) : t("Stopped recording"));
  }, []);

  /** Starts recording the pane in front to an asciinema file the user picks, or stops. */
  const toggleRecording = useCallback(() => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    const pane = getPane(tab?.activePaneId);
    if (!pane) return;
    if (pane.recording()) return pane.stopRecording();
    if (!nativeHost) {
      setNotice(t("Recordings are written from the desktop app"));
      return;
    }
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "h");
    pane.startRecording(`${tab ? tabTitle(tab) : "Shelduck"} ${stamp}`);
  }, [nativeHost]);

  const recordingInputRef = useRef<HTMLInputElement>(null);
  /** Opens a recording in a tab of its own, which plays it. */
  const playRecording = useCallback(async (file: File) => {
    if (file.size > 64 * 1024 * 1024) {
      setNotice(t("This recording is too large to play"));
      return;
    }
    let cast;
    try {
      cast = parseCast(await file.text());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      return;
    }
    const profile = resolveProfile(undefined);
    if (!profile) return;
    const name = file.name.replace(/\.cast$/i, "");
    const tab = makeTab(profile);
    const next: TerminalTab = { ...tab, title: name, customTitle: name, panes: tab.panes.map((pane) => ({ ...pane, playback: { name, cast } })) };
    setTabs((current) => [...current, next]);
    setActiveTabId(next.id);
  }, [resolveProfile]);

  const markActivity = useCallback((tabId: string) => {
    if (tabId === activeTabIdRef.current) return;
    setActivity((current) => current.has(tabId) ? current : new Set([...current, tabId]));
  }, []);

  const splitActive = useCallback((direction: SplitDirection, profileId?: string) => {
    if (!activeTab) return;
    if (activeTab.panes.length >= MAX_PANES) {
      setNotice(t("A tab holds up to {count} panes", { count: MAX_PANES }));
      return;
    }
    const box = paneElement(activeTab.activePaneId)?.getBoundingClientRect();
    const room = direction === "vertical" ? box?.width : box?.height;
    const minimum = direction === "vertical" ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT;
    if (room && room < minimum * 2 + 1) {
      setNotice(t("Not enough room to split this pane"));
      return;
    }
    const profile = resolveProfile(profileId ?? activePane?.profile.id);
    if (!profile) return;
    const pane = makePane(profile, currentFolder());
    setTabs((current) => current.map((tab) => {
      if (tab.id !== activeTab.id) return tab;
      return { ...tab, panes: [...tab.panes, pane], layout: splitPane(tab.layout, tab.activePaneId, pane.id, direction), activePaneId: pane.id, zoomedPaneId: undefined };
    }));
  }, [activePane?.profile.id, activeTab, currentFolder, resolveProfile]);

  const closePane = useCallback((tabId: string, paneId: string) => {
    const targetTab = tabsRef.current.find((tab) => tab.id === tabId);
    if (!targetTab) return;
    if (targetTab.panes.length <= 1) {
      closeTab(tabId);
      return;
    }
    setTabs((current) => current.map((tab) => {
      if (tab.id !== tabId || !tab.panes.some((pane) => pane.id === paneId)) return tab;
      const { layout, focusId } = removePane(tab.layout, paneId);
      if (!layout) return tab;
      const panes = tab.panes.filter((pane) => pane.id !== paneId);
      const activePaneId = tab.activePaneId === paneId ? focusId ?? paneIds(layout)[0]! : tab.activePaneId;
      return { ...tab, panes, layout, activePaneId, zoomedPaneId: undefined };
    }));
  }, [closeTab]);

  const closeActivePane = useCallback(() => {
    if (activeTab) closePane(activeTab.id, activeTab.activePaneId);
  }, [activeTab, closePane]);

  /** A pane, its shell still running, in a tab of its own next to the one it leaves. */
  const movePaneToNewTab = useCallback(async (tabId: string, paneId: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const model = tab?.panes.find((pane) => pane.id === paneId);
    const { layout, focusId } = tab ? removePane(tab.layout, paneId) : { layout: null };
    if (!tab || !model || !layout) return;
    const pane: TerminalPaneModel = { ...model, id: crypto.randomUUID(), handoffId: undefined, screen: undefined, moved: await getPane(paneId)?.detach() ?? { screen: "" } };
    const fresh: TerminalTab = { id: crypto.randomUUID(), title: tab.activePaneId === paneId ? tab.title : model.profile.name, panes: [pane], layout: paneLeaf(pane.id), activePaneId: pane.id };
    setTabs((current) => {
      const next = current.map((candidate) => candidate.id !== tabId ? candidate : {
        ...candidate,
        panes: candidate.panes.filter((other) => other.id !== paneId),
        layout,
        activePaneId: candidate.activePaneId === paneId ? focusId ?? paneIds(layout)[0]! : candidate.activePaneId,
        zoomedPaneId: undefined,
      });
      next.splice(next.findIndex((candidate) => candidate.id === tabId) + 1, 0, fresh);
      return pinnedFirst(next);
    });
    setActiveTabId(fresh.id);
  }, []);

  /**
   * Another tab's panes, shells still running, in the tab in front: on its right, or
   * beside the pane it was dropped on.
   */
  const mergeIntoActiveTab = useCallback(async (sourceId: string, beside?: DockTarget) => {
    const target = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
    const source = tabsRef.current.find((tab) => tab.id === sourceId);
    if (!target || !source || target.id === source.id || closingRef.current.has(sourceId)) return;
    if (target.panes.length + source.panes.length > MAX_PANES) {
      setNotice(t("A tab holds {count} panes at most", { count: MAX_PANES }));
      return;
    }
    const ids = new Map(source.panes.map((pane) => [pane.id, crypto.randomUUID()]));
    const panes = await Promise.all(source.panes.map(async (pane): Promise<TerminalPaneModel> => ({
      ...pane,
      id: ids.get(pane.id)!,
      handoffId: undefined,
      screen: undefined,
      moved: await getPane(pane.id)?.detach() ?? { screen: "" },
    })));
    const incoming = renamePanes(source.layout, ids);
    const joined = beside && target.panes.some((pane) => pane.id === beside.paneId)
      ? insertBeside(target.layout, beside.paneId, incoming, beside.side === "left" || beside.side === "right" ? "vertical" : "horizontal", beside.side === "left" || beside.side === "top")
      : normalizeLayout({ type: "split", direction: "vertical", sizes: [0.5, 0.5], children: [target.layout, incoming] }) ?? target.layout;
    setTabs((current) => current.filter((tab) => tab.id !== sourceId).map((tab) => tab.id !== target.id ? tab : {
      ...tab,
      panes: [...tab.panes, ...panes],
      layout: joined,
      activePaneId: ids.get(source.activePaneId) ?? tab.activePaneId,
      zoomedPaneId: undefined,
    }));
  }, []);

  // A tab dragged over the panes in front: the half of the pane it would take.
  const [dock, setDock] = useState<(DockTarget & { rect: Rect }) | null>(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const dockOver = useCallback((tabId: string, point: { x: number; y: number } | null) => {
    const source = tabsRef.current.find((tab) => tab.id === tabId);
    const target = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
    const element = point && document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>(".workspace__tab.is-visible .pane[data-pane-id]");
    if (!point || !element || !source || !target || source.id === target.id || source.panes.length + target.panes.length > MAX_PANES) {
      if (dockRef.current) setDock(null);
      return false;
    }
    const bounds = element.getBoundingClientRect();
    const x = (point.x - bounds.left) / bounds.width;
    const y = (point.y - bounds.top) / bounds.height;
    // The nearest edge: the pane gives that half to the tab.
    const side = ([["left", x], ["right", 1 - x], ["top", y], ["bottom", 1 - y]] as const).reduce((best, next) => next[1] < best[1] ? next : best)[0];
    const half = side === "left" || side === "right" ? bounds.width / 2 : bounds.height / 2;
    const rect = {
      x: side === "right" ? bounds.left + half : bounds.left,
      y: side === "bottom" ? bounds.top + half : bounds.top,
      width: side === "left" || side === "right" ? half : bounds.width,
      height: side === "top" || side === "bottom" ? half : bounds.height,
    };
    const paneId = element.dataset.paneId!;
    const previous = dockRef.current;
    if (previous?.paneId !== paneId || previous.side !== side) setDock({ paneId, side, rect });
    return true;
  }, []);
  const dockTab = useCallback((tabId: string) => {
    const target = dockRef.current;
    setDock(null);
    if (target) void mergeIntoActiveTab(tabId, target);
  }, [mergeIntoActiveTab]);

  /** The pixel boxes of a tab's panes, as drawn. */
  const paneRects = (tab: TerminalTab) => {
    const rects = new Map<string, Rect>();
    for (const pane of tab.panes) {
      const box = paneElement(pane.id)?.getBoundingClientRect();
      if (box) rects.set(pane.id, { x: box.left, y: box.top, width: box.width, height: box.height });
    }
    return rects;
  };

  /** Moves an edge of the pane in front toward `direction` by a twentieth of its split. */
  const resizeActivePane = useCallback((direction: FocusDirection) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    if (!tab || tab.panes.length < 2 || tab.zoomedPaneId) return false;
    const found = dividerFor(tab.layout, tab.activePaneId, direction);
    const split = found && nodeAt(tab.layout, found.path);
    const divider = found && computeLayout(tab.layout).dividers.find((candidate) => candidate.index === found.index && candidate.path.join(".") === found.path.join("."));
    const container = document.querySelector<HTMLElement>(".workspace__tab.is-visible");
    if (!found || split?.type !== "split" || !divider || !container) return true;
    const across = split.direction === "vertical";
    const pixels = Math.max(1, across ? divider.splitRect.width * container.clientWidth : divider.splitRect.height * container.clientHeight);
    const minimum = (node: LayoutNode) => minimumExtent(node, split.direction, across ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT) / pixels;
    const sizes = resizePair(split.sizes, found.index, found.sign * 0.05, minimum(split.children[found.index]!), minimum(split.children[found.index + 1]!));
    setTabs((current) => current.map((candidate) => candidate.id === tab.id ? { ...candidate, layout: setSplitSizes(candidate.layout, found.path, sizes) } : candidate));
    return true;
  }, []);

  /** The pane in front trades places with its neighbor on that side. */
  const swapActivePane = useCallback((direction: FocusDirection) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === activeTabIdRef.current);
    if (!tab || tab.panes.length < 2) return;
    const neighbor = findNeighbor(paneRects(tab), tab.activePaneId, direction);
    if (!neighbor) {
      setNotice(direction === "left" ? t("No pane on the left") : direction === "right" ? t("No pane on the right") : direction === "up" ? t("No pane above") : t("No pane below"));
      return;
    }
    setTabs((current) => current.map((candidate) => candidate.id === tab.id ? { ...candidate, layout: swapPanes(candidate.layout, tab.activePaneId, neighbor), zoomedPaneId: undefined } : candidate));
  }, []);

  const evenOutPanes = useCallback(() => {
    setTabs((current) => current.map((tab) => tab.id === activeTabIdRef.current ? { ...tab, layout: evenLayout(tab.layout) } : tab));
  }, []);

  const focusNeighborPane = useCallback((key: string) => {
    const direction = arrowDirections[key];
    if (!activeTab || activeTab.panes.length < 2 || !direction) return false;
    // Hidden panes have no place to move to: moving ends the zoom first.
    if (activeTab.zoomedPaneId) {
      togglePaneZoom();
      return true;
    }
    const next = findNeighbor(paneRects(activeTab), activeTab.activePaneId, direction);
    if (next) setActivePane(activeTab.id, next);
    return true;
  }, [activeTab, setActivePane, togglePaneZoom]);

  const duplicateTab = useCallback((tabId: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const pane = tab?.panes.find((candidate) => candidate.id === tab.activePaneId) ?? tab?.panes[0];
    if (!tab || !pane) return;
    const profile = resolveProfile(pane.profile.id);
    if (!profile) return;
    const next = { ...makeTab(profile, pane.cwd), color: tab.color };
    setTabs((current) => [...current, next]);
    setActiveTabId(next.id);
  }, [resolveProfile]);

  /** The tab's shell again, in its folder, in an admin window. */
  const openTabAsAdmin = useCallback((tabId: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const pane = tab?.panes.find((candidate) => candidate.id === tab.activePaneId) ?? tab?.panes[0];
    if (pane) openAsAdmin(pane.profile.id, pane.cwd);
  }, [openAsAdmin]);

  const renameTab = useCallback((tabId: string, name: string) => {
    const customTitle = name.trim().slice(0, 120) || undefined;
    setTabs((current) => current.map((tab) => tab.id === tabId ? { ...tab, customTitle } : tab));
  }, []);

  const setTabColor = useCallback((tabId: string, color: TabColor | undefined) => {
    setTabs((current) => current.map((tab) => tab.id === tabId ? { ...tab, color } : tab));
  }, []);

  const beginPaneResize = (event: ReactPointerEvent<HTMLDivElement>, tabId: string, divider: Divider) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const tab = tabsRef.current.find((candidate) => candidate.id === tabId);
    const split = tab && nodeAt(tab.layout, divider.path);
    const container = event.currentTarget.parentElement;
    if (!container || split?.type !== "split") return;
    const { direction, index, path } = divider;
    const across = direction === "vertical";
    const pixels = Math.max(1, across ? divider.splitRect.width * container.clientWidth : divider.splitRect.height * container.clientHeight);
    const paneMinimum = across ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT;
    const minFirst = minimumExtent(split.children[index]!, direction, paneMinimum) / pixels;
    const minSecond = minimumExtent(split.children[index + 1]!, direction, paneMinimum) / pixels;
    const start = across ? event.clientX : event.clientY;
    const key = `${path.join(".")}:${index}`;
    setResizingDivider(key);
    document.documentElement.classList.add("is-resizing", `is-resizing--${direction}`);

    const move = (moveEvent: PointerEvent) => {
      const delta = ((across ? moveEvent.clientX : moveEvent.clientY) - start) / pixels;
      const sizes = resizePair(split.sizes, index, delta, minFirst, minSecond);
      setTabs((currentTabs) => currentTabs.map((candidate) => candidate.id === tabId ? { ...candidate, layout: setSplitSizes(candidate.layout, path, sizes) } : candidate));
    };
    const finish = () => {
      document.documentElement.classList.remove("is-resizing", `is-resizing--${direction}`);
      setResizingDivider(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  /** Zooms the pane in front: its profile's own size if it has one, the app's otherwise. */
  const adjustFontSize = useCallback((delta: number) => {
    const profileId = activeProfileIdRef.current;
    const size = (value: number) => Math.min(32, Math.max(8, value + delta));
    setPreferences((current) => {
      const own = profileId && Object.hasOwn(current.profileLooks, profileId) ? current.profileLooks[profileId]?.fontSize : undefined;
      return own !== undefined && profileId
        ? { ...current, profileLooks: withLook(current.profileLooks, profileId, { fontSize: size(own) }) }
        : { ...current, fontSize: size(current.fontSize) };
    });
  }, []);

  const openSettings = useCallback((page?: SettingsPage) => {
    setSettingsPage(page);
    setSettingsOpen(true);
  }, []);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setSearchResult(null);
  }, []);

  const jumpToCommand = useCallback((direction: -1 | 1) => {
    if (!getPane(activePane?.id)?.jumpToCommand(direction)) setNotice(t("This shell doesn't mark its commands"));
  }, [activePane?.id]);

  const copyLastOutput = useCallback(() => {
    setNotice(getPane(activePane?.id)?.copyLastOutput() ? t("Output copied") : t("No command output to copy yet"));
  }, [activePane?.id]);

  const keys = preferences.keybindings;
  const tabCommands = useMemo(() => tabs.filter((tab) => !closing.has(tab.id)).map((tab, index): PaletteCommand => {
    const pane = tab.panes.find((candidate) => candidate.id === tab.activePaneId) ?? tab.panes[0];
    return {
      id: `tab-${tab.id}`,
      group: t("Tabs"),
      label: tabTitle(tab),
      detail: pane?.cwd ? folderParts(pane.cwd).name : pane?.profile.name,
      icon: pane ? <ProfileIcon kind={pane.profile.kind} accent={pane.profile.accent} icon={pane.profile.icon} size={15} /> : undefined,
      shortcut: index < 9 ? `Ctrl+Alt+${index + 1}` : undefined,
      keywords: tab.panes.map((candidate) => `${candidate.profile.name} ${candidate.cwd ?? ""}`).join(" "),
      run: () => setActiveTabId(tab.id),
    };
  }), [closing, tabs, preferences.language]);
  const openTabSwitcher = useCallback(() => {
    setPaletteMode("tabs");
    setPaletteOpen(true);
  }, []);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  /** What the shells' own history files hold, read once a run. */
  const shellHistoryRef = useRef<Promise<HistoryEntry[]> | null>(null);
  const openHistory = useCallback(() => {
    setHistory(loadHistory());
    setPaletteMode("history");
    setPaletteOpen(true);
    if (!nativeHost) return;
    shellHistoryRef.current ??= invoke<HistoryEntry[]>("shell_history").catch(() => []);
    void shellHistoryRef.current.then((fromShells) => setHistory(withShellHistory(loadHistory(), fromShells)));
  }, [nativeHost]);
  const historyCommands = useMemo(() => {
    if (paletteMode !== "history") return [];
    const now = Date.now();
    const typeIn = (command: string, run: boolean) => {
      const pane = getPane(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)?.activePaneId);
      if (!pane) return setNotice(t("No shell to run it in"));
      pane.write(run ? `${command}\r` : command);
      pane.focus();
    };
    return history.map((entry, index): PaletteCommand => {
      const [first = "", ...more] = entry.command.split("\n");
      const failed = typeof entry.code === "number" && entry.code !== 0;
      return {
        id: `history-${index}`,
        group: historyGroup(entry, now),
        label: more.length ? `${first} …` : first,
        detail: [entry.cwd && folderParts(entry.cwd).name, entry.at !== undefined && entry.shell, failed && t("exit {code}", { code: String(entry.code) })].filter(Boolean).join(" · ") || undefined,
        icon: <History size={15} />,
        keywords: `${entry.command} ${entry.cwd ?? ""} ${entry.shell ?? ""}`,
        run: () => typeIn(entry.command, true),
        alternate: { label: t("type it without running"), run: () => typeIn(entry.command, false) },
      };
    });
  }, [history, paletteMode, preferences.language]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const defaultProfile = resolveProfile();
    return [
      { id: "new-tab", group: t("Tabs"), label: t("New tab"), detail: defaultProfile?.name, icon: <Plus size={15} />, shortcut: keys.newTab, run: () => openNewTab() },
      { id: "save-workspace", group: t("Workspaces"), label: t("Save these tabs as a workspace…"), icon: <Save size={15} />, keywords: "layout session", run: saveTabsAsWorkspace },
      ...workspaces.map((workspace): PaletteCommand => ({ id: `workspace-${workspace.id}`, group: t("Workspaces"), label: t("Open workspace: {name}", { name: workspace.name }), detail: describeWorkspace(workspace), icon: <LayoutPanelTop size={15} />, keywords: "layout session tabs", run: () => openSavedWorkspace(workspace) })),
      ...preferences.savedCommands.filter((saved) => saved.command.trim()).map((saved): PaletteCommand => ({
        id: `saved-${saved.id}`, group: t("Saved commands"), label: savedCommandLabel(saved), detail: saved.name.trim() ? saved.command.split(/\r?\n/)[0] : undefined,
        icon: <TerminalSquare size={15} />, keywords: `run snippet ${saved.command}`, shortcut: saved.shortcut, run: () => runSavedCommand(saved),
      })),
      { id: "save-command", group: t("Saved commands"), label: t("Save a command…"), icon: <Plus size={15} />, keywords: "snippet saved commands", run: () => openSettings("behavior") },
      ...(!offersAdministrator ? [] : [{ id: "new-administrator-tab", group: t("Tabs"), label: t("New tab as administrator"), detail: defaultProfile?.name, icon: <ShieldCheck size={15} />, keywords: "admin elevated uac sudo", shortcut: keys.newAdministratorTab, run: () => openAsAdmin() }]),
      { id: "group-tab", group: t("Tabs"), label: t("Add this tab to a new group…"), icon: <FolderPlus size={15} />, keywords: "tab group gather fold", run: () => activeTab && !activeTab.pinned && groupTab(activeTab.id) },
      { id: "rename-tab", group: t("Tabs"), label: t("Rename tab"), icon: <Pencil size={15} />, keywords: "title name", shortcut: keys.renameTab, run: () => activeTab && setRenamingTabId(activeTab.id) },
      { id: "move-tab-left", group: t("Tabs"), label: t("Move tab left"), icon: <ArrowLeftRight size={15} />, keywords: "order reorder", shortcut: keys.moveTabLeft, run: () => shiftActiveTab(-1) },
      { id: "move-tab-right", group: t("Tabs"), label: t("Move tab right"), icon: <ArrowLeftRight size={15} />, keywords: "order reorder", shortcut: keys.moveTabRight, run: () => shiftActiveTab(1) },
      { id: "reopen-tab", group: t("Tabs"), label: t("Reopen closed tab"), icon: <Undo2 size={15} />, keywords: "undo restore closed", shortcut: keys.reopenTab || undefined, run: reopenClosedTab },
      { id: "duplicate-tab", group: t("Tabs"), label: t("Duplicate tab"), icon: <CopyPlus size={15} />, run: () => activeTab && duplicateTab(activeTab.id) },
      { id: "next-tab", group: t("Tabs"), label: t("Next tab"), icon: <ArrowLeftRight size={15} />, shortcut: keys.nextTab, run: () => cycleTab(1) },
      { id: "previous-tab", group: t("Tabs"), label: t("Previous tab"), icon: <ArrowLeftRight size={15} />, shortcut: keys.previousTab, run: () => cycleTab(-1) },
      { id: "close-tab", group: t("Tabs"), label: t("Close tab"), icon: <X size={15} />, shortcut: keys.closeTab, run: () => activeTab && closeTab(activeTab.id) },
      { id: "close-other-tabs", group: t("Tabs"), label: t("Close other tabs"), icon: <PanelTopClose size={15} />, run: () => activeTab && removeTabs(closable(tabsRef.current.filter((tab) => tab.id !== activeTab.id))) },
      ...(activeTab ? [{ id: "pin-tab", group: t("Tabs"), label: activeTab.pinned ? t("Unpin this tab") : t("Pin this tab"), icon: activeTab.pinned ? <PinOff size={15} /> : <Pin size={15} />, keywords: "keep lock", run: () => togglePin(activeTab.id) }] : []),
      ...profiles.filter((profile) => profile.available).map((profile): PaletteCommand => ({
        id: `new-${profile.id}`, group: t("Profiles"), label: profileCommandLabel(profile), detail: profileTag(profile) ?? (profileGroup(profile) === "custom" ? t("Custom") : undefined),
        icon: <ProfileIcon kind={profile.kind} accent={profile.accent} icon={profile.icon} size={15} />, keywords: `${profile.kind} ${profileGroupLabels[profileGroup(profile)]} shell`, run: () => openNewTab(profile.id),
      })),
      ...(!offersAdministrator ? [] : profiles.filter((profile) => profile.available && profileGroup(profile) !== "ssh").map((profile): PaletteCommand => ({
        id: `administrator-${profile.id}`, group: t("Run as administrator"), label: t("{name} as administrator", { name: profile.name }),
        icon: <ShieldCheck size={15} />, keywords: `admin elevated uac sudo ${profile.kind}`, run: () => openAsAdmin(profile.id),
      }))),
      { id: "split-right", group: t("Panes"), label: t("Split right"), icon: <Columns2 size={15} />, shortcut: keys.splitVertical, run: () => splitActive("vertical") },
      { id: "split-down", group: t("Panes"), label: t("Split down"), icon: <Rows2 size={15} />, shortcut: keys.splitHorizontal, run: () => splitActive("horizontal") },
      ...((activeTab?.panes.length ?? 0) > 1 ? [{ id: "zoom-pane", group: t("Panes"), label: activeTab?.zoomedPaneId ? t("Show every pane") : t("Zoom pane"), icon: <Maximize2 size={15} />, keywords: "maximize fill focus", shortcut: keys.togglePaneZoom, run: togglePaneZoom }] : []),
      { id: "close-pane", group: t("Panes"), label: t("Close pane"), icon: <SquareX size={15} />, shortcut: keys.closePane, run: closeActivePane },
      ...(activeTab && activeTab.panes.length > 1 ? [
        { id: "even-panes", group: t("Panes"), label: t("Even out panes"), icon: <Equal size={15} />, keywords: "equalize balance sizes", run: evenOutPanes },
        ...(["left", "right", "up", "down"] as const).map((direction): PaletteCommand => ({
          id: `swap-${direction}`, group: t("Panes"),
          label: direction === "up" ? t("Swap pane with the one above") : direction === "down" ? t("Swap pane with the one below") : direction === "left" ? t("Swap pane with the one on the left") : t("Swap pane with the one on the right"),
          icon: <ArrowLeftRight size={15} />, keywords: "move exchange", run: () => swapActivePane(direction),
        })),
      ] : []),
      ...(activeTab && activeTab.panes.length > 1 ? [{ id: "pane-to-tab", group: t("Panes"), label: t("Move pane to a new tab"), icon: <SquareArrowOutUpRight size={15} />, keywords: "break detach split", run: () => void movePaneToNewTab(activeTab.id, activeTab.activePaneId) }] : []),
      ...(activeTab?.watch
        ? [{ id: "unwatch", group: t("Tabs"), label: t("Stop watching this tab"), icon: <EyeOff size={15} />, run: () => watchTab(activeTab.id) }]
        : activeTab ? [
          { id: "watch-output", group: t("Tabs"), label: t("Watch this tab for output"), icon: <Eye size={15} />, keywords: "monitor activity notify", run: () => watchTab(activeTab.id, "output") },
          { id: "watch-silence", group: t("Tabs"), label: t("Watch this tab for {seconds} s of silence", { seconds: SILENCE_SECONDS }), icon: <Hourglass size={15} />, keywords: "monitor quiet idle notify", run: () => watchTab(activeTab.id, "silence") },
        ] : []),
      { id: "broadcast-all", group: t("Tabs"), label: broadcastAll ? t("Stop typing in every tab") : t("Type in every tab"), icon: <Radio size={15} />, keywords: "broadcast input sync all tabs servers", shortcut: keys.toggleBroadcastAll || undefined, run: toggleBroadcastAll },
      { id: "broadcast", group: t("Panes"), label: activeTab?.broadcast ? t("Stop typing in every pane") : t("Type in every pane"), icon: <Radio size={15} />, keywords: "broadcast input sync panes", shortcut: keys.toggleBroadcast, run: () => toggleBroadcast() },
      ...[undefined, ...tabColors].map((color): PaletteCommand => ({
        id: `tab-color-${color?.id ?? "none"}`, group: t("Tab color"), label: t("Tab color: {name}", { name: color ? t(color.name) : t("None") }), keywords: "colour",
        icon: <span className={`palette__swatch ${color ? "" : "palette__swatch--none"}`} style={color ? { background: color.value } : undefined} />,
        run: () => activeTab && setTabColor(activeTab.id, color?.id),
      })),
      { id: "find", group: t("Terminal"), label: t("Find"), icon: <Search size={15} />, shortcut: keys.find, run: openSearch },
      { id: "copy", group: t("Terminal"), label: t("Copy"), icon: <Copy size={15} />, shortcut: "Ctrl+C", run: () => getPane(activePane?.id)?.copy() },
      { id: "mark-mode", group: t("Terminal"), label: t("Mark mode"), detail: t("Select with the keyboard"), icon: <TextCursorInput size={15} />, keywords: "select keyboard copy cursor", shortcut: keys.markMode, run: () => getPane(activePane?.id)?.markMode() },
      { id: "copy-colors", group: t("Terminal"), label: t("Copy with colors"), icon: <Palette size={15} />, keywords: "html rich formatted", run: () => { if (!getPane(activePane?.id)?.copyWithColors()) setNotice(t("Select some text first")); } },
      { id: "paste", group: t("Terminal"), label: t("Paste"), icon: <ClipboardPaste size={15} />, shortcut: "Ctrl+V", run: () => getPane(activePane?.id)?.paste() },
      { id: "select-all", group: t("Terminal"), label: t("Select all"), icon: <TextSelect size={15} />, run: () => getPane(activePane?.id)?.selectAll() },
      { id: "clear", group: t("Terminal"), label: t("Clear scrollback"), icon: <Eraser size={15} />, run: () => getPane(activePane?.id)?.clear() },
      { id: "previous-command", group: t("Terminal"), label: t("Previous command"), icon: <ArrowUpToLine size={15} />, keywords: "jump scroll prompt", shortcut: keys.previousCommand, run: () => jumpToCommand(-1) },
      { id: "next-command", group: t("Terminal"), label: t("Next command"), icon: <ArrowDownToLine size={15} />, keywords: "jump scroll prompt", shortcut: keys.nextCommand, run: () => jumpToCommand(1) },
      { id: "copy-output", group: t("Terminal"), label: t("Copy last command output"), icon: <ClipboardCheck size={15} />, keywords: "result", run: copyLastOutput },
      { id: "switch-tab", group: t("Tabs"), label: t("Switch to a tab…"), icon: <ArrowLeftRight size={15} />, keywords: "go jump find tab", shortcut: keys.switchTab, run: () => requestAnimationFrame(openTabSwitcher) },
      { id: "find-everywhere", group: t("Terminal"), label: t("Find in every tab…"), icon: <Search size={15} />, keywords: "search grep all tabs panes", shortcut: keys.findEverywhere, run: () => setFindEverywhereOpen(true) },
      { id: "save-output", group: t("Terminal"), label: t("Save output to a file…"), icon: <FileDown size={15} />, keywords: "export log text scrollback", run: () => saveOutput("all") },
      { id: "pane-zoom-in", group: t("Panes"), label: t("Bigger text in this pane"), detail: "Ctrl+Shift+Wheel", icon: <ZoomIn size={15} />, keywords: "font size zoom pane only", run: () => zoomPane(1) },
      { id: "pane-zoom-out", group: t("Panes"), label: t("Smaller text in this pane"), icon: <ZoomOut size={15} />, keywords: "font size zoom pane only", run: () => zoomPane(-1) },
      ...(activePane?.fontDelta ? [{ id: "pane-zoom-reset", group: t("Panes"), label: t("Reset this pane's text size"), icon: <ZoomIn size={15} />, keywords: "font size zoom pane", run: () => zoomPane(0) }] : []),
      { id: "read-only", group: t("Panes"), label: activePane?.readOnly ? t("Unlock pane") : t("Make pane read-only"), icon: activePane?.readOnly ? <LockOpen size={15} /> : <Lock size={15} />, keywords: "lock protect input keys", run: toggleReadOnly },
      { id: "open-folder", group: t("Terminal"), label: t("Open this folder in {app}", { app: t(fileManagerName) }), detail: activePane?.cwd ? folderParts(activePane.cwd).name : undefined, icon: <FolderOpen size={15} />, keywords: "explorer directory cwd", run: openPaneFolder },
      { id: "save-html", group: t("Terminal"), label: t("Save output as a web page…"), icon: <FileCode size={15} />, keywords: "export html colors report", run: () => saveOutput("html") },
      { id: "log-output", group: t("Terminal"), label: logging.has(activePane?.id ?? "") ? t("Stop logging") : t("Log output to a file…"), icon: <ScrollText size={15} />, keywords: "transcript script session text", run: toggleLog },
      { id: "record-pane", group: t("Terminal"), label: recording.has(activePane?.id ?? "") ? t("Stop recording") : t("Record pane…"), icon: <Video size={15} />, keywords: "asciinema cast demo video capture", run: toggleRecording },
      ...(settingsFile ? [{ id: "settings-file", group: t("Settings"), label: t("Open the settings file"), icon: <FileCode size={15} />, keywords: "json edit text settings.json", run: openSettingsFile }] : []),
      ...extensions.flatMap((extension) => (pluginCommands.get(extension.id) ?? []).map((command): PaletteCommand => ({
        id: `plugin-${extension.id}-${command.id}`, group: extension.name, label: command.label, icon: <Blocks size={15} />, keywords: "extension plugin",
        run: () => pluginsRef.current.get(extension.id)?.run(command.id),
      }))),
      { id: "search-history", group: t("Terminal"), label: t("Search command history"), icon: <History size={15} />, keywords: "previous commands run again recent", shortcut: keys.searchHistory, run: openHistory },
      { id: "play-recording", group: t("Terminal"), label: t("Play a recording…"), icon: <Play size={15} />, keywords: "asciinema cast replay open", run: () => recordingInputRef.current?.click() },
      { id: "save-last-output", group: t("Terminal"), label: t("Save last command output to a file…"), icon: <FileDown size={15} />, keywords: "export log result", run: () => saveOutput("last") },
      ...recentFolders.map((folder): PaletteCommand => ({ id: `recent-${folder}`, group: t("Recent folders"), label: t("Open a tab in {folder}", { folder: folderParts(folder).name }), detail: folderParts(folder).parent, icon: <FolderOpen size={15} />, keywords: `recent folder cd ${folder}`, run: () => openNewTab(undefined, folder) })),
      { id: "zoom-in", group: t("View"), label: t("Zoom in"), icon: <ZoomIn size={15} />, shortcut: keys.zoomIn, run: () => adjustFontSize(1) },
      { id: "zoom-out", group: t("View"), label: t("Zoom out"), icon: <Minus size={15} />, shortcut: keys.zoomOut, run: () => adjustFontSize(-1) },
      { id: "zoom-reset", group: t("View"), label: t("Reset zoom"), shortcut: keys.zoomReset, run: () => setPreferences((current) => ({ ...current, fontSize: defaultPreferences.fontSize })) },
      { id: "compact-tabs", group: t("View"), label: preferences.tabDensity === "compact" ? t("Use normal tabs") : t("Use compact tabs"), run: () => setPreferences((current) => ({ ...current, tabDensity: current.tabDensity === "compact" ? "comfortable" : "compact" })) },
      ...[...themes, ...preferences.customThemes].map((candidate): PaletteCommand => ({
        id: `theme-${candidate.id}`, group: t("Theme"), label: t("Theme: {name}", { name: candidate.name }), keywords: `color scheme ${candidate.scheme}`,
        icon: <span className="palette__swatch" style={{ background: candidate.background, boxShadow: `inset 0 0 0 4px ${candidate.background}, inset 0 0 0 9px ${candidate.accent}` }} />,
        run: () => setPreferences((current) => ({ ...current, themeId: candidate.id, accent: candidate.accent })),
      })),
      { id: "settings", group: t("App"), label: t("Settings"), icon: <Settings2 size={15} />, shortcut: keys.settings, run: () => openSettings() },
      { id: "appearance", group: t("App"), label: t("Appearance settings"), icon: <Palette size={15} />, keywords: "theme font", run: () => openSettings("appearance") },
      { id: "keyboard", group: t("App"), label: t("Keyboard shortcuts"), icon: <Keyboard size={15} />, keywords: "keybindings", run: () => openSettings("keyboard") },
      { id: "profiles", group: t("App"), label: t("Profile settings"), icon: <Monitor size={15} />, keywords: "shells wsl ssh custom default", run: () => openSettings("profiles") },
    ];
  }, [preferences.language, extensions, pluginCommands, settingsFile, openSettingsFile, activePane?.id, activeTab, adjustFontSize, closeActivePane, closeTab, copyLastOutput, cycleTab, duplicateTab, shiftActiveTab, groupTab, jumpToCommand, keys, openAsAdmin, openNewTab, openSavedWorkspace, openSearch, saveTabsAsWorkspace, workspaces, openSettings, preferences.customThemes, preferences.tabDensity, profiles, removeTabs, resolveProfile, setTabColor, splitActive, toggleBroadcast, togglePaneZoom, watchTab, runSavedCommand, preferences.savedCommands, saveOutput, recentFolders, logging, recording, toggleRecording, openHistory, toggleLog, togglePin, movePaneToNewTab, evenOutPanes, swapActivePane, broadcastAll, toggleBroadcastAll, openPaneFolder, toggleReadOnly, reopenClosedTab, zoomPane]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-shortcut-recorder], [data-mark-mode]")) return;
      const isTerminalInput = target?.classList.contains("xterm-helper-textarea");
      if (!isTerminalInput && target?.matches("input, textarea, select, [contenteditable='true']")) return;
      const action = (shortcut: string, run: () => void) => {
        if (!matchesShortcut(event, shortcut)) return false;
        event.preventDefault();
        event.stopPropagation();
        run();
        return true;
      };
      if (action(keys.commandPalette, () => setPaletteOpen((open) => !open))) return;
      if (action(keys.settings, () => (settingsOpen ? setSettingsOpen(false) : openSettings()))) return;
      if (overlayOpen || menu) return;
      if (action(keys.newTab, () => openNewTab())) return;
      if (offersAdministrator && action(keys.newAdministratorTab, () => openAsAdmin())) return;
      if (action(keys.find, openSearch)) return;
      if (action(keys.splitVertical, () => splitActive("vertical"))) return;
      if (action(keys.splitHorizontal, () => splitActive("horizontal"))) return;
      if (action(keys.closePane, closeActivePane)) return;
      if (action(keys.toggleBroadcast, () => toggleBroadcast())) return;
      if (action(keys.togglePaneZoom, togglePaneZoom)) return;
      if (action(keys.markMode, () => getPane(activeTab?.activePaneId)?.markMode())) return;
      if (action(keys.toggleBroadcastAll, toggleBroadcastAll)) return;
      if (action(keys.reopenTab, reopenClosedTab)) return;
      const saved = preferencesRef.current.savedCommands.find((candidate) => candidate.shortcut && matchesShortcut(event, candidate.shortcut));
      if (saved && saved.command.trim()) {
        event.preventDefault();
        event.stopPropagation();
        runSavedCommand(saved);
        return;
      }
      // A full-screen program (htop, mc) keeps F2 and whatever else it is bound to.
      if (activeTab && !getPane(activeTab.activePaneId)?.fullScreen() && action(keys.renameTab, () => setRenamingTabId(activeTab.id))) return;
      if (action(keys.moveTabLeft, () => shiftActiveTab(-1))) return;
      if (action(keys.moveTabRight, () => shiftActiveTab(1))) return;
      if (action(keys.findEverywhere, () => setFindEverywhereOpen(true))) return;
      if (action(keys.switchTab, openTabSwitcher)) return;
      if (action(keys.searchHistory, openHistory)) return;
      if (action(keys.nextTab, () => cycleTab(1))) return;
      if (action(keys.previousTab, () => cycleTab(-1))) return;
      if (action(keys.zoomIn, () => adjustFontSize(1))) return;
      if (action(keys.zoomOut, () => adjustFontSize(-1))) return;
      if (action(keys.zoomReset, () => setPreferences((current) => ({ ...current, fontSize: defaultPreferences.fontSize })))) return;
      if (activeTab && action(keys.closeTab, () => closeTab(activeTab.id))) return;
      // A shell that marks no commands keeps these keys: editors and TUIs use Ctrl+Up and Ctrl+Down.
      const jump = (shortcut: string, direction: -1 | 1) => {
        if (!matchesShortcut(event, shortcut) || !getPane(activeTab?.activePaneId)?.jumpToCommand(direction)) return false;
        event.preventDefault();
        event.stopPropagation();
        return true;
      };
      if (jump(keys.previousCommand, -1) || jump(keys.nextCommand, 1)) return;
      if (event.altKey && !event.ctrlKey && !event.shiftKey && focusNeighborPane(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const arrow = arrowDirections[event.key];
      if (arrow && event.altKey && event.shiftKey && !event.ctrlKey && resizeActivePane(arrow)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // On Windows AltGr arrives as Ctrl+Alt; never steal the character it types (~ # { [ | on AZERTY…).
      const typesCharacter = event.key.length === 1 && !/^[0-9]$/.test(event.key);
      if (event.ctrlKey && event.altKey && !event.shiftKey && !event.getModifierState("AltGraph") && !typesCharacter && /^Digit[1-9]$/.test(event.code)) {
        const visible = tabsRef.current.filter((tab) => !closingRef.current.has(tab.id));
        const digit = Number(event.code.slice(5));
        const target = digit === 9 ? visible.at(-1) : visible[digit - 1];
        if (target) {
          event.preventDefault();
          event.stopPropagation();
          setActiveTabId(target.id);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [activeTab, adjustFontSize, closeActivePane, closeTab, cycleTab, focusNeighborPane, keys, menu, openAsAdmin, openNewTab, openSearch, openSettings, overlayOpen, settingsOpen, shiftActiveTab, splitActive, toggleBroadcast, togglePaneZoom, openTabSwitcher, openHistory, resizeActivePane, runSavedCommand, toggleBroadcastAll, reopenClosedTab]);

  const menuEntries = (open: OpenMenu): MenuEntry[] => {
    if (open.kind === "profiles") {
      const defaultId = resolveProfile()?.id;
      const sections = profileMenuSections(profiles);
      const grouped = sections.some((section) => section.heading);
      return [
        ...sections.flatMap(({ heading, profiles: members }, index): MenuEntry[] => [
          ...(index > 0 ? ["separator" as const] : []),
          ...(heading ? [{ heading }] : []),
          ...members.map((profile): MenuEntry => ({
            id: profile.id,
            label: profile.name,
            detail: profile.available ? (grouped ? undefined : profileTag(profile)) : profileGroup(profile) === "custom" ? t("Program not found") : t("Not installed"),
            disabled: !profile.available,
            icon: <ProfileIcon kind={profile.kind} accent={profile.accent} icon={profile.icon} />,
            shortcut: profile.id === defaultId ? keys.newTab : undefined,
            run: () => openNewTab(profile.id),
            alternate: !offersAdministrator || profileGroup(profile) === "ssh" ? undefined : { label: t("Run as administrator"), icon: <ShieldCheck size={14} />, run: () => openAsAdmin(profile.id) },
          })),
        ]),
        ...(recentFolders.length ? [
          "separator" as const,
          { heading: t("Recent folders") },
          ...recentFolders.slice(0, 5).map((folder): MenuEntry => ({ id: `recent-${folder}`, label: folderParts(folder).name, detail: folderParts(folder).parent, icon: <FolderOpen size={15} />, run: () => openNewTab(undefined, folder) })),
        ] : []),
        "separator",
        { heading: t("Workspaces") },
        ...workspaces.map((workspace): MenuEntry => ({ id: `workspace-${workspace.id}`, label: workspace.name, detail: describeWorkspace(workspace), icon: <LayoutPanelTop size={15} />, run: () => openSavedWorkspace(workspace) })),
        { id: "save-workspace", label: t("Save these tabs as a workspace…"), icon: <Save size={15} />, run: saveTabsAsWorkspace },
        "separator",
        { id: "palette", label: t("Command palette"), icon: <Search size={15} />, shortcut: keys.commandPalette, run: () => setPaletteOpen(true) },
        { id: "settings", label: t("Settings"), icon: <Settings2 size={15} />, shortcut: keys.settings, run: () => openSettings() },
      ];
    }
    if (open.kind === "group") {
      const members = tabs.filter((tab) => tab.group?.id === open.groupId);
      const group = members[0]?.group;
      if (!group) return [];
      return [
        { id: "rename-group", label: t("Rename group…"), icon: <Pencil size={15} />, run: () => renameGroup(open.groupId) },
        { id: "fold-group", label: group.folded ? t("Show its tabs") : t("Fold it away"), run: () => toggleGroup(open.groupId) },
        { id: "new-in-group", label: t("New tab in this group"), icon: <Plus size={15} />, run: () => {
          const profile = resolveProfile();
          if (!profile) return;
          const next = { ...makeTab(profile, currentFolder()), group };
          setTabs((current) => joinGroup([...current, next], next.id, group));
          setActiveTabId(next.id);
        } },
        "separator",
        { heading: t("Color") },
        {
          label: t("Group color"),
          swatches: tabColors.map((option) => ({
            id: `group-color-${option.id}`,
            label: t(option.name),
            color: option.value,
            checked: group.color === option.id,
            run: () => setTabs((current) => updateGroup(current, open.groupId, { color: option.id })),
          })),
        },
        "separator",
        { id: "ungroup", label: t("Ungroup"), icon: <FolderMinus size={15} />, run: () => setTabs((current) => ungroup(current, open.groupId)) },
        { id: "close-group", label: members.length === 1 ? t("Close its tab") : t("Close its {count} tabs", { count: members.length }), icon: <X size={15} />, disabled: closable(members).length === 0, run: () => removeTabs(closable(members)) },
      ];
    }
    if (open.kind === "tab") {
      const index = tabs.findIndex((tab) => tab.id === open.tabId);
      const color = tabs[index]?.color;
      const inGroup = tabs[index]?.group;
      const groups = [...new Map(tabs.flatMap((tab) => tab.group && tab.group.id !== inGroup?.id ? [[tab.group.id, tab.group] as const] : [])).values()];
      return [
        { id: "rename", label: t("Rename tab"), icon: <Pencil size={15} />, shortcut: keys.renameTab, run: () => setRenamingTabId(open.tabId) },
        { id: "pin", label: tabs[index]?.pinned ? t("Unpin tab") : t("Pin tab"), icon: tabs[index]?.pinned ? <PinOff size={15} /> : <Pin size={15} />, run: () => togglePin(open.tabId) },
        ...(tabs[index]?.pinned ? [] : [
          { id: "group-new", label: t("Add to a new group…"), icon: <FolderPlus size={15} />, run: () => groupTab(open.tabId) },
          ...groups.map((group) => ({ id: `group-${group.id}`, label: t("Add to {name}", { name: group.name }), icon: <span className="menu__dot" style={{ background: tabColorValue(group.color) }} />, run: () => setTabs((current) => joinGroup(current, open.tabId, group)) })),
          ...(inGroup ? [{ id: "group-leave", label: t("Remove from {name}", { name: inGroup.name }), icon: <FolderMinus size={15} />, run: () => setTabs((current) => leaveGroup(current, open.tabId)) }] : []),
        ]),
        { id: "duplicate", label: t("Duplicate tab"), icon: <CopyPlus size={15} />, run: () => duplicateTab(open.tabId) },
        ...(nativeHost && tabs.length > 1 ? [{ id: "new-window", label: t("Move to new window"), icon: <AppWindow size={15} />, run: () => void moveTabOut(open.tabId, true) }] : []),
        ...(!offersAdministrator ? [] : [{ id: "administrator", label: t("Open as administrator"), icon: <ShieldCheck size={15} />, run: () => openTabAsAdmin(open.tabId) }]),
        { id: "split-right", label: t("Split right"), icon: <Columns2 size={15} />, disabled: open.tabId !== activeTabId, run: () => splitActive("vertical") },
        { id: "broadcast", label: tabs[index]?.broadcast ? t("Stop typing in every pane") : t("Type in every pane"), icon: <Radio size={15} />, shortcut: open.tabId === activeTabId ? keys.toggleBroadcast : undefined, run: () => toggleBroadcast(open.tabId) },
        ...(open.tabId !== activeTabId && activeTab ? [{ id: "merge", label: t("Move into the tab in front"), detail: tabTitle(activeTab), icon: <Combine size={15} />, disabled: activeTab.panes.length + (tabs[index]?.panes.length ?? 0) > MAX_PANES, run: () => void mergeIntoActiveTab(open.tabId) }] : []),
        ...(tabs[index]?.watch
          ? [{ id: "unwatch", label: t("Stop watching"), icon: <EyeOff size={15} />, run: () => watchTab(open.tabId) }]
          : [
            { id: "watch-output", label: t("Watch for output"), icon: <Eye size={15} />, run: () => watchTab(open.tabId, "output") },
            { id: "watch-silence", label: t("Watch for {seconds} s of silence", { seconds: SILENCE_SECONDS }), icon: <Hourglass size={15} />, run: () => watchTab(open.tabId, "silence") },
          ]),
        "separator",
        { heading: t("Color") },
        {
          label: t("Tab color"),
          swatches: [undefined, ...tabColors].map((option) => ({
            id: `color-${option?.id ?? "none"}`,
            label: option ? t(option.name) : t("No color"),
            color: option?.value,
            checked: color === option?.id,
            run: () => setTabColor(open.tabId, option?.id),
          })),
        },
        "separator",
        { id: "close-right", label: t("Close tabs to the right"), disabled: closable(tabs.slice(index + 1)).length === 0, run: () => removeTabs(closable(tabs.slice(index + 1))) },
        { id: "close-others", label: t("Close other tabs"), disabled: closable(tabs.filter((tab) => tab.id !== open.tabId)).length === 0, run: () => removeTabs(closable(tabs.filter((tab) => tab.id !== open.tabId))) },
        { id: "close", label: t("Close tab"), icon: <X size={15} />, shortcut: open.tabId === activeTabId ? keys.closeTab : undefined, run: () => closeTab(open.tabId) },
      ];
    }
    const pane = getPane(activePane?.id);
    const full = (activeTab?.panes.length ?? 0) >= MAX_PANES;
    return [
      { id: "copy", label: t("Copy"), icon: <Copy size={15} />, shortcut: "Ctrl+C", disabled: !pane?.hasSelection(), run: () => pane?.copy() },
      { id: "copy-colors", label: t("Copy with colors"), icon: <Palette size={15} />, disabled: !pane?.hasSelection(), run: () => pane?.copyWithColors() },
      { id: "paste", label: t("Paste"), icon: <ClipboardPaste size={15} />, shortcut: "Ctrl+V", run: () => pane?.paste() },
      { id: "select-all", label: t("Select all"), icon: <TextSelect size={15} />, run: () => pane?.selectAll() },
      { id: "copy-output", label: t("Copy last output"), icon: <ClipboardCheck size={15} />, disabled: !pane?.hasCommandOutput(), run: copyLastOutput },
      { id: "save-output", label: t("Save output…"), icon: <FileDown size={15} />, run: () => saveOutput("all") },
      { id: "save-html", label: t("Save as a web page…"), icon: <FileCode size={15} />, run: () => saveOutput("html") },
      { id: "read-only", label: activePane?.readOnly ? t("Unlock pane") : t("Make read-only"), icon: activePane?.readOnly ? <LockOpen size={15} /> : <Lock size={15} />, run: toggleReadOnly },
      { id: "open-folder", label: t("Open folder in {app}", { app: t(fileManagerName) }), icon: <FolderOpen size={15} />, disabled: !activePane?.cwd, run: openPaneFolder },
      { id: "log-output", label: logging.has(activePane?.id ?? "") ? t("Stop logging") : t("Log output to a file…"), icon: <ScrollText size={15} />, run: toggleLog },
      { id: "record-pane", label: recording.has(activePane?.id ?? "") ? t("Stop recording") : t("Record pane…"), icon: <Video size={15} />, run: toggleRecording },
      "separator",
      { id: "find", label: t("Find…"), icon: <Search size={15} />, shortcut: keys.find, run: openSearch },
      { id: "split-right", label: t("Split right"), icon: <Columns2 size={15} />, shortcut: keys.splitVertical, disabled: full, run: () => splitActive("vertical") },
      { id: "split-down", label: t("Split down"), icon: <Rows2 size={15} />, shortcut: keys.splitHorizontal, disabled: full, run: () => splitActive("horizontal") },
      ...((activeTab?.panes.length ?? 0) > 1 ? [{ id: "zoom-pane", label: activeTab?.zoomedPaneId ? t("Show every pane") : t("Zoom pane"), icon: <Maximize2 size={15} />, shortcut: keys.togglePaneZoom, run: togglePaneZoom }] : []),
      "separator",
      { id: "clear", label: t("Clear scrollback"), icon: <Eraser size={15} />, run: () => pane?.clear() },
      ...(activeTab && activeTab.panes.length > 1 ? [{ id: "even-panes", label: t("Even out panes"), icon: <Equal size={15} />, run: evenOutPanes }] : []),
      ...(activeTab && activeTab.panes.length > 1 ? [{ id: "pane-to-tab", label: t("Move to a new tab"), icon: <SquareArrowOutUpRight size={15} />, run: () => void movePaneToNewTab(activeTab.id, activeTab.activePaneId) }] : []),
      { id: "close-pane", label: (activeTab?.panes.length ?? 0) > 1 ? t("Close pane") : t("Close tab"), icon: <SquareX size={15} />, shortcut: (activeTab?.panes.length ?? 0) > 1 ? keys.closePane : keys.closeTab, run: closeActivePane },
    ];
  };

  const requestSearch = (backwards: boolean) => setSearchSignal((current) => ({ nonce: current.nonce + 1, backwards }));
  // A rename started from a menu or the palette keeps the focus in its field.
  const closeOverlayFocus = () => requestAnimationFrame(() => {
    if (renamingRef.current) return;
    // The closing overlay may have opened another one (Find from a menu) that took focus.
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.closest(".xterm")) return;
    getPane(activePane?.id)?.focus();
  });
  const noShells = ready && nativeHost && !profiles.some((profile) => profile.available);

  const tabsOnSide = preferences.tabPosition === "side" && !isQuickTerminal;
  return (
    <main className={`app ${ready ? "is-ready" : ""} ${tabsOnSide ? "tabs-side" : ""}`} data-quick={isQuickTerminal ? quickMotion : undefined}>
      <input ref={recordingInputRef} hidden type="file" accept=".cast" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void playRecording(file);
      }} />
      {nativeHost && platform === "linux" && !isQuickTerminal && <ResizeEdges />}
      {drawn.backgroundMode === "image" && backgroundUrl && <BackgroundImage url={backgroundUrl} look={drawn} />}
      <Titlebar
        tabs={tabs}
        activeTabId={activeTabId}
        activity={activity}
        finished={finished}
        closing={closing}
        renamingId={renaming ? renamingTabId : null}
        progress={progress}
        newTabShortcut={keys.newTab}
        administrator={isAdministrator}
        quick={isQuickTerminal}
        onHide={hideQuickTerminal}
        paletteShortcut={keys.commandPalette}
        settingsShortcut={keys.settings}
        onSelectTab={setActiveTabId}
        onCloseTab={closeTab}
        onUnpinTab={togglePin}
        onToggleGroup={toggleGroup}
        onGroupContextMenu={(groupId, x, y) => setMenu({ kind: "group", groupId, x, y })}
        onMoveTab={moveTab}
        onTearOff={nativeHost ? tearOffTab : undefined}
        onDockOver={dockOver}
        onDock={dockTab}
        sidebar={tabsOnSide ? sidebar : null}
        onNewTab={() => openNewTab()}
        onOpenProfileMenu={(x, y) => setMenu({ kind: "profiles", x, y })}
        onTabContextMenu={(tabId, x, y) => setMenu({ kind: "tab", tabId, x, y })}
        onRenameStart={setRenamingTabId}
        onRename={renameTab}
        onRenameEnd={() => setRenamingTabId(null)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => openSettings()}
      />

      {tabsOnSide && <aside className="tab-sidebar" ref={setSidebar} aria-label={t("Tabs")} />}
      <div className="workspace">
        {tabs.map((tab) => {
          const visible = tab.id === activeTabId;
          if (!visible && deferredTabs.has(tab.id)) return null;
          const { panes: rects, dividers } = computeLayout(tab.layout);
          const zoomed = tab.zoomedPaneId && tab.panes.length > 1 ? tab.zoomedPaneId : undefined;
          const titled = preferences.paneTitles && tab.panes.length > 1 && !zoomed;
          return (
            <div key={tab.id} className={`workspace__tab ${visible ? "is-visible" : ""}`} aria-hidden={!visible}>
              {/* Panes stay in one flat, keyed list whatever the tree looks like, so React never
                  remounts a terminal (and restarts its shell) when the layout changes shape. */}
              <div className={`panes ${tab.panes.length > 1 && !zoomed ? "is-split" : ""} ${tab.broadcast || broadcastAll ? "is-broadcast" : ""}`}>
                {tab.panes.map((pane) => {
                  const focused = visible && pane.id === tab.activePaneId && !overlayOpen && !searchOpen && !menu && !renaming;
                  return (
                    <div key={pane.id} className={`pane ${pane.id === tab.activePaneId ? "is-active" : ""} ${titled ? "has-title" : ""}`} data-pane-id={pane.id} style={paneStyle(zoomed ? (pane.id === zoomed ? WHOLE_TAB : undefined) : rects.get(pane.id))}>
                      {titled && (
                        <div className="pane__title" onMouseDown={() => setActivePane(tab.id, pane.id)}>
                          <ProfileIcon kind={pane.profile.kind} accent={pane.profile.accent} icon={pane.profile.icon} size={13} />
                          <span className="pane__name">{pane.title ?? pane.profile.name}</span>
                          {pane.cwd && <span className="pane__folder">{folderParts(pane.cwd).name}</span>}
                        </div>
                      )}
                      {pane.playback ? (
                        <RecordingPlayer
                          cast={pane.playback.cast}
                          name={pane.playback.name}
                          preferences={lookOf(pane.profile.id)}
                          focused={focused}
                          onFocus={() => setActivePane(tab.id, pane.id)}
                        />
                      ) : (
                      <TerminalPane
                        paneId={pane.id}
                        profile={pane.profile}
                        startIn={pane.cwd}
                        handoffId={pane.handoffId}
                        moved={pane.moved}
                        restoredScreen={pane.screen}
                        startCommand={pane.startCommand}
                        readOnly={pane.readOnly}
                        fontDelta={pane.fontDelta}
                        onPaneZoom={(delta) => zoomPane(delta, pane.id)}
                        preferences={lookOf(pane.profile.id)}
                        focused={focused}
                        visible={visible && (!zoomed || pane.id === zoomed)}
                        searchRequest={visible && pane.id === tab.activePaneId && searchOpen ? { query: searchQuery, nonce: searchSignal.nonce, backwards: searchSignal.backwards, ...searchOptions } : undefined}
                        onFocus={() => setActivePane(tab.id, pane.id)}
                        onFontSizeDelta={adjustFontSize}
                        onTitleChange={(title) => setPaneTitle(tab.id, pane, title)}
                        onActivity={() => markActivity(tab.id)}
                        onOutput={() => {
                          watcher.output(tab.id);
                          changedScreensRef.current.add(pane.id);
                        }}
                        onLog={(path) => paneLogged(pane.id, path)}
                        onRecord={(path) => paneRecorded(pane.id, path)}
                        onHighlight={(highlight, line) => highlightSeen(tab.id, highlight, line)}
                        onCommandFinished={(command) => commandFinished(tab.id, command, pane)}
                        onNotify={(title, body) => programNotification(tab.id, title, body)}
                        onFolderChange={(cwd) => setPaneFolder(tab.id, pane.id, cwd)}
                        onNotice={setNotice}
                        onReady={splashReady}
                        onProgress={(report) => reportProgress(tab.id, report)}
                        onSearchResult={setSearchResult}
                        onInput={(data) => broadcastInput(tab.id, pane.id, data)}
                        onContextMenu={(x, y) => { setActivePane(tab.id, pane.id); setMenu({ kind: "terminal", x, y }); }}
                        onClose={() => closePane(tab.id, pane.id)}
                      />
                      )}
                    </div>
                  );
                })}
                {/* Outer dividers come last so they win where hit areas meet at a T junction. */}
                {!zoomed && dividers.sort((a, b) => b.path.length - a.path.length).map((divider) => {
                  const key = `${divider.path.join(".")}:${divider.index}`;
                  return (
                    <div
                      key={key}
                      className={`pane-divider pane-divider--${divider.direction} ${visible && resizingDivider === key ? "is-dragging" : ""}`}
                      style={dividerStyle(divider)}
                      role="separator"
                      aria-orientation={divider.direction === "vertical" ? "vertical" : "horizontal"}
                      aria-label={t("Resize panes")}
                      onPointerDown={(event) => beginPaneResize(event, tab.id, divider)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}

        {noShells && (
          <div className="empty-state">
            <h2>{t("No shell found")}</h2>
            <p>{isWindows
              ? t("Shelduck looks for PowerShell, Command Prompt, Git Bash and WSL. None of them could be found on this PC.")
              : t("Shelduck looks for bash, zsh, fish and PowerShell. None of them could be found on this computer.")}</p>
          </div>
        )}

        <SearchBar
          open={searchOpen}
          query={searchQuery}
          options={searchOptions}
          onOptionsChange={(options) => {
            setPreferences((current) => ({ ...current, searchCaseSensitive: options.caseSensitive, searchWholeWord: options.wholeWord, searchRegex: options.regex }));
            setSearchSignal((current) => ({ nonce: current.nonce + 1, backwards: false }));
          }}
          result={searchResult}
          onQueryChange={(query) => { setSearchQuery(query); if (!query) setSearchResult(null); setSearchSignal((current) => ({ nonce: current.nonce + 1, backwards: false })); }}
          onNext={() => requestSearch(false)}
          onPrevious={() => requestSearch(true)}
          onClose={() => { setSearchOpen(false); setSearchResult(null); closeOverlayFocus(); }}
        />
      </div>

      {menu && <Menu {...menu} label={menu.kind === "profiles" ? t("Open a profile") : menu.kind === "tab" ? t("Tab") : menu.kind === "group" ? t("Tab group") : t("Terminal")} width={menu.kind === "terminal" ? 250 : menu.kind === "tab" || menu.kind === "group" ? 260 : 280} entries={menuEntries(menu)} onClose={() => { setMenu(null); closeOverlayFocus(); }} />}

      <Suspense fallback={null}>
        <FindEverywhere
          open={findEverywhereOpen}
          tabs={tabs}
          onClose={() => { setFindEverywhereOpen(false); closeOverlayFocus(); }}
          onReveal={(tabId, paneId, found) => {
            setActivePane(tabId, paneId);
            // Once the tab is in front and the pane has its size.
            requestAnimationFrame(() => requestAnimationFrame(() => getPane(paneId)?.reveal(found)));
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <SettingsPanel
          open={settingsOpen}
          initialPage={settingsPage}
          profiles={profiles}
          preferences={preferences}
          onChange={setPreferences}
          onClose={() => { setSettingsOpen(false); closeOverlayFocus(); }}
          backdrop={drawn.backgroundMode === "image" && backgroundUrl ? { url: backgroundUrl, theme } : undefined}
          onReset={() => {
            setPreferences({ ...defaultPreferences, keybindings: { ...defaultKeybindings } });
            void forgetBackgroundImage().catch(() => undefined);
            setNotice(t("Settings reset"));
          }}
          onClearSession={() => {
            clearSession();
            void forgetScreens().catch(() => undefined);
          }}
          onClearHistory={clearHistory}
          onProfilesChanged={refreshProfiles}
          launchers={launchers}
          defaultTerminal={defaultTerminal}
          onDefaultTerminalChange={changeDefaultTerminal}
          workspaces={workspaces}
          quickTerminalProblem={quickTerminalProblem}
          sync={syncsSettings ? { problem: syncProblem, choose: () => void chooseSyncFile() } : undefined}
          settingsFile={settingsFile ? { ...settingsFile, open: openSettingsFile } : undefined}
          account={account}
          onAccountChange={savesSession && !isTabsWindow ? changeAccount : undefined}
          cloudProblem={cloudProblem}
          extensions={runsPlugins ? { installed: extensions, account, logs: pluginLogs, onInstall: installExtension, onUninstall: uninstallExtension, onToggle: toggleExtension } : undefined}
          onWorkspacesChange={changeWorkspaces}
          administrator={isAdministrator}
        />
        <CommandPalette
          open={paletteOpen}
          commands={paletteMode === "tabs" ? tabCommands : paletteMode === "history" ? historyCommands : commands}
          placeholder={paletteMode === "tabs" ? t("Type part of a tab's name, folder or shell") : paletteMode === "history" ? t("Search the commands you ran, in every shell") : undefined}
          empty={paletteMode === "tabs" ? t("No tab matches") : paletteMode === "history" ? (history.length ? t("No command matches") : t("Commands you run in any shell show up here")) : undefined}
          fromQuery={paletteMode === "commands" ? paletteSsh : undefined}
          limit={paletteMode === "history" ? 300 : undefined}
          code={paletteMode === "history"}
          onClose={() => { setPaletteOpen(false); setPaletteMode("commands"); closeOverlayFocus(); }}
        />
      </Suspense>

      {confirmation && (
        <div className="overlay overlay--dialog" role="presentation" onMouseDown={() => setConfirmation(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); setConfirmation(null); }}>
            <h2 id="confirm-title">{confirmation.title}</h2>
            <p>{confirmation.body}</p>
            <form
              className="dialog__form"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const values = (confirmation.inputs ?? []).map((_, index) => String(form.get(`value-${index}`) ?? "").trim());
                if (values.some((value) => !value)) return;
                const { run } = confirmation;
                setConfirmation(null);
                run(values);
              }}
            >
              {confirmation.inputs?.map((input, index) => (
                <label className="dialog__field" key={input.label}>
                  <span>{input.label}</span>
                  <input className="field" name={`value-${index}`} defaultValue={input.value} maxLength={input.maxLength ?? 60} required spellCheck={false} autoFocus={index === 0} onFocus={(event) => event.currentTarget.select()} />
                </label>
              ))}
              <div className="dialog__actions">
                <button className="button" type="button" onClick={() => setConfirmation(null)}>{t("Cancel")}</button>
                {confirmation.alternative && (
                  <button className="button" type="button" onClick={() => { const { run } = confirmation.alternative!; setConfirmation(null); run(); }}>{confirmation.alternative.action}</button>
                )}
                <button className="button button--primary" type="submit" autoFocus={!confirmation.inputs?.length}>{confirmation.action}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {dock && <div className="dock-zone" aria-hidden="true" style={{ left: dock.rect.x, top: dock.rect.y, width: dock.rect.width, height: dock.rect.height }} />}
      {notice && <div className="toast" role="status">{notice}</div>}
      {askingUsage && preferences.usageReports === "ask" && (
        <div className="offer offer--wide" role="dialog" aria-label={t("Usage statistics")}>
          <span>{t("Help improve Shelduck? Once a day, it can send its version, your system and which features are on. Never commands, folders or anything you type.")}</span>
          <button className="button" type="button" onClick={() => setPreferences((current) => ({ ...current, usageReports: "no" }))}>{t("No thanks")}</button>
          <button className="button button--primary" type="button" onClick={() => setPreferences((current) => ({ ...current, usageReports: "yes" }))}>{t("Send")}</button>
        </div>
      )}
      {workspaceOffer && (
        <div className="offer" role="status">
          <span>{t("This folder has a workspace: “{name}”.", { name: workspaceOffer.name })}</span>
          <button className="button button--primary" type="button" onClick={() => { openSavedWorkspace(workspaceOffer); setWorkspaceOffer(null); }}>{t("Open its tabs")}</button>
          <button className="icon-button" type="button" aria-label={t("Not now")} title={t("Not now")} onClick={() => setWorkspaceOffer(null)}><X size={14} /></button>
        </div>
      )}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true"><span key={announcement.count}>{announcement.text}</span></div>
      {update && <UpdateBanner update={update} onDismiss={() => { dismissUpdate(update.version); setUpdate(null); }} />}
    </main>
  );
}
