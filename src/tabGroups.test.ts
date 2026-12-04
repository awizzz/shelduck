import { describe, expect, it } from "vitest";
import { arrangeTabs, joinGroup, leaveGroup, nextGroupColor, readGroup, shownTabs, ungroup, updateGroup } from "./tabGroups";
import type { TabGroup, TerminalTab } from "./types";

const web: TabGroup = { id: "web", name: "Web", color: "blue" };
const db: TabGroup = { id: "db", name: "Database", color: "green" };
const tab = (id: string, group?: TabGroup, pinned?: boolean) => ({ id, group, pinned }) as TerminalTab;
const order = (tabs: TerminalTab[]) => tabs.map((each) => each.group ? `${each.id}:${each.group.id}` : each.id).join(" ");

describe("tab groups", () => {
  it("keeps a group's tabs together, where its first one is", () => {
    const tabs = [tab("a"), tab("b", web), tab("c"), tab("d", web), tab("e", db), tab("p", web, true)];
    expect(order(arrangeTabs(tabs))).toBe("p a b:web d:web c e:db");
  });

  it("gives every tab of a group the same name, color and fold", () => {
    const tabs = arrangeTabs([tab("a", web), tab("b", { ...web, name: "Old" })]);
    expect(tabs[1]!.group).toBe(tabs[0]!.group);
  });

  it("adds a tab after the group's last one, unfolded", () => {
    const tabs = [tab("a", { ...web, folded: true }), tab("b"), tab("c", web), tab("d")];
    const joined = joinGroup(tabs, "d", web);
    expect(order(joined)).toBe("a:web c:web d:web b");
    expect(joined.every((each) => !each.group?.folded)).toBe(true);
    expect(order(joinGroup([tab("a"), tab("b")], "b", db))).toBe("a b:db");
  });

  it("lets a tab out just after its group", () => {
    expect(order(leaveGroup([tab("a", web), tab("b", web), tab("c")], "a"))).toBe("b:web a c");
  });

  it("renames, folds and ungroups every tab of a group", () => {
    const tabs = [tab("a", web), tab("b", web), tab("c", db)];
    const renamed = updateGroup(tabs, "web", { name: "  Front  ", folded: true });
    expect(renamed.map((each) => each.group?.name)).toEqual(["Front", "Front", "Database"]);
    expect(updateGroup(tabs, "web", { name: "   " })[0]!.group?.name).toBe("Web");
    expect(order(ungroup(tabs, "web"))).toBe("a b c:db");
  });

  it("hides a folded group's tabs, except the one in front", () => {
    const folded = { ...web, folded: true };
    expect(shownTabs([tab("a", folded), tab("b", folded), tab("c")], "b").map((each) => each.id)).toEqual(["b", "c"]);
  });

  it("picks a color no group wears yet", () => {
    expect(nextGroupColor([tab("a", web)])).toBe("green");
    expect(nextGroupColor([])).toBe("blue");
  });

  it("reads back only well-formed groups", () => {
    expect(readGroup({ id: "web", name: "Web", color: "blue", folded: true })).toEqual({ id: "web", name: "Web", color: "blue", folded: true });
    expect(readGroup({ id: "web", name: "Web", color: "chartreuse" })).toBeUndefined();
    expect(readGroup({ id: "<script>", name: "Web", color: "blue" })).toBeUndefined();
    expect(readGroup("web")).toBeUndefined();
  });
});
