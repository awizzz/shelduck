import { describe, expect, it } from "vitest";
import { workspaceFolder, workspaceFor } from "./workspaceFinder";
import type { PersistedLayout } from "./types";
import type { Workspace } from "./workspaces";

const pane = (cwd?: string): PersistedLayout => ({ type: "pane", profileId: "shelduck", cwd });
const workspace = (name: string, ...layouts: PersistedLayout[]): Workspace => ({
  id: name,
  name,
  savedAt: 0,
  snapshot: { version: 3, activeTabIndex: 0, tabs: layouts.map((layout) => ({ title: name, activePaneIndex: 0, layout })) },
});

describe("workspaces that find you", () => {
  const api = workspace("api", pane("C:\\Users\\zoe\\code\\api"), { type: "split", direction: "vertical", sizes: [0.5, 0.5], children: [pane("C:\\Users\\zoe\\code\\api\\src"), pane("c:\\users\\zoe\\code\\api\\tests")] });
  const site = workspace("site", pane("/home/zoe/site"), pane("/home/zoe/site/docs"));
  const everything = workspace("everything", pane("C:\\Users\\zoe\\code\\api"), pane("D:\\games"));
  const home = workspace("home", pane("/home/zoe"), pane("/home/zoe/notes"));

  it("finds the folder all the panes share", () => {
    expect(workspaceFolder(api)).toBe("C:\\Users\\zoe\\code\\api");
    expect(workspaceFolder(site)).toBe("/home/zoe/site");
    expect(workspaceFolder(everything)).toBeUndefined();
    expect(workspaceFolder(home, "/home/zoe")).toBeUndefined();
    expect(workspaceFolder(workspace("none", pane()))).toBeUndefined();
  });

  it("offers the closest workspace for a folder or one inside it", () => {
    const api2 = workspace("api-tests", pane("C:\\Users\\zoe\\code\\api\\tests"));
    expect(workspaceFor("C:\\Users\\zoe\\code\\api\\src\\routes", [api, site])?.name).toBe("api");
    expect(workspaceFor("c:/users/zoe/code/api/tests", [api, api2])?.name).toBe("api-tests");
    expect(workspaceFor("/home/zoe/site", [api, site])?.name).toBe("site");
    expect(workspaceFor("/home/zoe/sites", [site])).toBeUndefined();
    expect(workspaceFor("/home/zoe/notes", [home], "/home/zoe")).toBeUndefined();
  });
});
