import { describe, expect, it } from "vitest";
import { blanksIn } from "./savedCommands";
import { checkPackage, withExtension, type ExtensionPackage } from "./extensions";
import { defaultPreferences } from "./preferences";

// The extensions in extensions/ are published as Shelduck's own: every item they bring must
// survive the checks an install runs, or it would vanish without a word.
const manifests = import.meta.glob("../extensions/*/extension.json", { eager: true, import: "default" }) as Record<string, ExtensionPackage>;

describe("Shelduck's own extensions", () => {
  it("are all there", () => {
    expect(Object.keys(manifests).length).toBeGreaterThanOrEqual(6);
  });

  for (const [path, manifest] of Object.entries(manifests)) {
    it(`installs everything ${path.split("/").at(-2)} brings`, () => {
      expect(checkPackage({ ...manifest, plugin: manifest.plugin && { ...manifest.plugin, code: "//" } })).not.toBeTypeOf("string");
      const { themes = [], savedCommands = [], highlights = [] } = manifest.contributes ?? {};
      const installed = withExtension({ ...defaultPreferences, highlights: [], savedCommands: [] }, manifest);
      expect(installed.customThemes.length - defaultPreferences.customThemes.length).toBe(themes.length);
      expect(installed.savedCommands).toHaveLength(savedCommands.length);
      expect(installed.highlights).toHaveLength(highlights.length);
      // Only the blanks meant to be asked for.
      for (const saved of installed.savedCommands) for (const blank of blanksIn(saved.command)) expect(["branch", "container", "host"]).toContain(blank);
    });
  }
});
