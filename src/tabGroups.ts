import { t } from "./i18n";
import { isTabColor } from "./themes";
import type { TabGroup, TerminalTab } from "./types";

/*
 * Each tab of a group carries the group (its id, name, color and whether it's folded), so
 * a group lives as long as one of its tabs, and travels with them: sessions, workspaces,
 * other windows. The tabs of a group always sit next to each other.
 */

const MAX_NAME = 40;

/** Where the last tab of group `groupId` is, or -1. */
function lastOf(tabs: readonly TerminalTab[], groupId: string): number {
  for (let index = tabs.length - 1; index >= 0; index--) if (tabs[index]!.group?.id === groupId) return index;
  return -1;
}

/**
 * Pinned tabs first, then the rest in their order, except that a group's tabs gather where
 * its first one is. Every tab of a group gets the same copy of it.
 */
export function arrangeTabs(tabs: readonly TerminalTab[]): TerminalTab[] {
  const groups = new Map<string, TabGroup>();
  for (const tab of tabs) if (tab.group && !tab.pinned && !groups.has(tab.group.id)) groups.set(tab.group.id, tab.group);
  const pinned = tabs.filter((tab) => tab.pinned).map((tab) => tab.group ? { ...tab, group: undefined } : tab);
  const loose = tabs.filter((tab) => !tab.pinned).map((tab) => {
    const group = tab.group && groups.get(tab.group.id);
    return group && group !== tab.group ? { ...tab, group } : tab;
  });
  const arranged = [...pinned];
  const placed = new Set<string>();
  for (const tab of loose) {
    if (!tab.group) arranged.push(tab);
    else if (!placed.has(tab.group.id)) {
      placed.add(tab.group.id);
      arranged.push(...loose.filter((member) => member.group?.id === tab.group!.id));
    }
  }
  return arranged;
}

/** A color the open groups don't wear yet, or the first one. */
export function nextGroupColor(tabs: readonly TerminalTab[]): TabGroup["color"] {
  const used = new Set(tabs.map((tab) => tab.group?.color));
  return GROUP_COLORS.find((color) => !used.has(color)) ?? GROUP_COLORS[0];
}

/** The order new groups take colors in: red, which reads as an error, comes last. */
const GROUP_COLORS = ["blue", "green", "purple", "orange", "teal", "pink", "yellow", "red"] as const satisfies ReadonlyArray<TabGroup["color"]>;

export function newGroup(name: string, tabs: readonly TerminalTab[]): TabGroup {
  return { id: crypto.randomUUID(), name: name.trim().slice(0, MAX_NAME) || t("Group"), color: nextGroupColor(tabs) };
}

/** `tabs` with tab `id` moved into `group`, after the tabs already in it. */
export function joinGroup(tabs: readonly TerminalTab[], id: string, group: TabGroup): TerminalTab[] {
  const tab = tabs.find((candidate) => candidate.id === id);
  if (!tab) return [...tabs];
  const others = tabs.filter((candidate) => candidate.id !== id);
  const last = lastOf(others, group.id);
  const moved = { ...tab, pinned: undefined, group: { ...group, folded: false } };
  const next = last < 0 ? [...tabs.map((candidate) => candidate.id === id ? moved : candidate)] : [...others.slice(0, last + 1), moved, ...others.slice(last + 1)];
  // Unfolded, so the tab that just joined stays in sight.
  return arrangeTabs(next.map((candidate) => candidate.group?.id === group.id ? { ...candidate, group: moved.group } : candidate));
}

/** `tabs` with tab `id` out of its group, just after it. */
export function leaveGroup(tabs: readonly TerminalTab[], id: string): TerminalTab[] {
  const tab = tabs.find((candidate) => candidate.id === id);
  if (!tab?.group) return [...tabs];
  const groupId = tab.group.id;
  const others = tabs.filter((candidate) => candidate.id !== id);
  const last = lastOf(others, groupId);
  const loose = { ...tab, group: undefined };
  if (last < 0) return tabs.map((candidate) => candidate.id === id ? loose : candidate);
  return [...others.slice(0, last + 1), loose, ...others.slice(last + 1)];
}

/** `tabs` with group `groupId` renamed, recolored or folded. */
export function updateGroup(tabs: readonly TerminalTab[], groupId: string, change: Partial<Omit<TabGroup, "id">>): TerminalTab[] {
  return tabs.map((tab) => {
    if (tab.group?.id !== groupId) return tab;
    const name = change.name === undefined ? tab.group.name : change.name.trim().slice(0, MAX_NAME) || tab.group.name;
    return { ...tab, group: { ...tab.group, ...change, name } };
  });
}

/** `tabs` with every tab of group `groupId` out of it. */
export function ungroup(tabs: readonly TerminalTab[], groupId: string): TerminalTab[] {
  return tabs.map((tab) => tab.group?.id === groupId ? { ...tab, group: undefined } : tab);
}

/** The tabs a strip shows: a folded group hides its tabs, except the one in front. */
export function shownTabs(tabs: readonly TerminalTab[], activeTabId: string): TerminalTab[] {
  return tabs.filter((tab) => !tab.group?.folded || tab.id === activeTabId);
}

/** A group read back from storage or another window, or nothing. */
export function readGroup(value: unknown): TabGroup | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const group = value as Record<string, unknown>;
  if (typeof group.id !== "string" || !/^[\w-]{1,64}$/.test(group.id)) return undefined;
  if (typeof group.name !== "string" || !isTabColor(group.color)) return undefined;
  return { id: group.id, name: group.name.slice(0, MAX_NAME) || t("Group"), color: group.color, ...(group.folded === true ? { folded: true } : {}) };
}
