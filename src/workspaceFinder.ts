import type { PersistedLayout } from "./types";
import type { Workspace } from "./workspaces";

/*
 * Workspaces that find you: going into the folder a workspace was saved in offers to open
 * it. A workspace's folder is the one all its panes share.
 */

const SEPARATORS = /[\\/]+/;

function folders(layout: PersistedLayout | undefined): string[] {
  if (!layout) return [];
  if (layout.type === "pane") return layout.cwd ? [layout.cwd] : [];
  return layout.children.flatMap(folders);
}

/** Folder paths compared as Windows does: case aside, either slash. */
const parts = (path: string) => path.replace(/[\\/]+$/, "").split(SEPARATORS).filter((part, index) => part || index === 0);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The deepest folder every pane of `workspace` was in, or undefined when that's a drive, the
 * root, or `home` itself: those hold everything and would match everywhere.
 */
export function workspaceFolder(workspace: Workspace, home?: string): string | undefined {
  const all = workspace.snapshot.tabs.flatMap((tab) => folders(tab.layout));
  if (all.length === 0) return undefined;
  let common = parts(all[0]!);
  for (const folder of all.slice(1)) {
    const next = parts(folder);
    let length = 0;
    while (length < common.length && length < next.length && same(common[length]!, next[length]!)) length++;
    common = common.slice(0, length);
  }
  if (common.filter(Boolean).length < 2) return undefined;
  const separator = all[0]!.includes("\\") ? "\\" : "/";
  const folder = common.join(separator) || separator;
  if (home && same(parts(home).join("/"), common.join("/"))) return undefined;
  return folder;
}

/** The workspace saved for `folder` or a folder it's in, the closest one; undefined when none. */
export function workspaceFor(folder: string, workspaces: readonly Workspace[], home?: string): Workspace | undefined {
  const here = parts(folder);
  let best: { workspace: Workspace; depth: number } | undefined;
  for (const workspace of workspaces) {
    const saved = workspaceFolder(workspace, home);
    if (!saved) continue;
    const there = parts(saved);
    if (there.length > here.length || !there.every((part, index) => same(part, here[index]!))) continue;
    if (!best || there.length > best.depth) best = { workspace, depth: there.length };
  }
  return best?.workspace;
}
