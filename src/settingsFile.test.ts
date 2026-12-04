import { describe, expect, it } from "vitest";
import { defaultPreferences } from "./preferences";
import { differs, readSettingsFile, settingsFileText } from "./settingsFile";

const current = { ...defaultPreferences, backgroundImage: "image:3f2b8c1e-5d4a-4b7c-9e2f-0a1b2c3d4e5f", syncFile: "D:\\sync\\shelduck.json" };

describe("the settings file", () => {
  it("writes every setting but the image and the sync file, and reads them back", () => {
    const text = settingsFileText(current);
    expect(text).toContain('"fontSize": ');
    expect(text).not.toContain('"backgroundImage":');
    expect(text).not.toContain('"syncFile":');
    const read = readSettingsFile(text, current);
    expect("preferences" in read && read.preferences).toEqual(current);
  });

  it("applies what was edited, and keeps the rest", () => {
    const read = readSettingsFile('{ "fontSize": 16, "cursorStyle": "bar" }', current);
    expect("preferences" in read && [read.preferences.fontSize, read.preferences.cursorStyle, read.preferences.themeId]).toEqual([16, "bar", current.themeId]);
    expect("preferences" in read && differs(read.preferences, current)).toBe(true);
  });

  it("puts a value that doesn't fit back in bounds", () => {
    const read = readSettingsFile('{ "fontSize": 400, "backgroundImage": "https://example.com/a.png" }', current);
    expect("preferences" in read && read.preferences.fontSize).toBe(32);
    expect("preferences" in read && read.preferences.backgroundImage).toBe(current.backgroundImage);
  });

  it("says where a mistake is", () => {
    const read = readSettingsFile('{\n  "fontSize": 16,\n  "cursorStyle": "bar",,\n}', current);
    expect("error" in read && read.error).toMatch(/line 3/);
    expect(readSettingsFile("[1, 2]", current)).toEqual({ error: "The file must hold one JSON object, between { and }." });
  });
});
