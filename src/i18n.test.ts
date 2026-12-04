import { afterEach, describe, expect, it } from "vitest";
import fr from "./locales/fr";
import app from "./locales/fr/app";
import settings from "./locales/fr/settings";
import terminal from "./locales/fr/terminal";
import { plural, setLanguage, systemLanguage, t } from "./i18n";

describe("the interface's language", () => {
  afterEach(() => setLanguage("en"));

  it("follows the system's first language it speaks", () => {
    expect(systemLanguage(["fr-FR", "en-US"])).toBe("fr");
    expect(systemLanguage(["de-DE", "fr-BE"])).toBe("fr");
    expect(systemLanguage(["de-DE"])).toBe("en");
    expect(systemLanguage([])).toBe("en");
  });

  it("translates, fills values in, and shows English for what isn't translated", () => {
    expect(t("New tab")).toBe("New tab");
    setLanguage("fr");
    expect(t("New tab")).toBe("Nouvel onglet");
    expect(t("A text nobody translated, {name}", { name: "Zoé" })).toBe("A text nobody translated, Zoé");
  });

  it("counts 0 and 1 as one in French, only 1 in English", () => {
    expect(plural(0, "{count} tab", "{count} tabs")).toBe("0 tabs");
    setLanguage("fr");
    expect(plural(0, "{count} tab", "{count} tabs")).toBe("0 onglet");
    expect(plural(2, "{count} tab", "{count} tabs")).toBe("2 onglets");
  });

  it("writes French the French way", () => {
    // A no-break space before : and inside « », a narrow one before ? ! ;, and ’ for apostrophes.
    // Operators quoted as code (!=, ??) aren't punctuation.
    const wrong = Object.values(fr).map((french) => french.replace(/!=|\?\?/g, "")).filter((french) =>
      / [:;?!»]/.test(french)
      || /« /.test(french)
      || /[^\u202f\u00a0 ][;?!]( |$)/.test(french)
      || /[A-Za-zÀ-ÿ]'[A-Za-zÀ-ÿ]/.test(french));
    expect(wrong).toEqual([]);
  });

  it("gives a text one translation, whichever part of the app has it", () => {
    const seen = new Map<string, string>();
    const differing: string[] = [];
    for (const area of [app, settings, terminal]) {
      for (const [english, french] of Object.entries(area)) {
        if (seen.has(english) && seen.get(english) !== french) differing.push(english);
        seen.set(english, french);
      }
    }
    expect(differing).toEqual([]);
  });

  it("has French for every text the code asks for", () => {
    const sources = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.ts", "!./locales/**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const literal = String.raw`"((?:[^"\\]|\\.)*)"`;
    const asked = new Set<string>();
    for (const source of Object.values(sources)) {
      for (const match of source.matchAll(new RegExp(String.raw`\bt\(\s*${literal}`, "g"))) asked.add(JSON.parse(`"${match[1]}"`));
      for (const match of source.matchAll(new RegExp(String.raw`\bplural\([^,()]+,\s*${literal},\s*${literal}`, "g"))) {
        asked.add(JSON.parse(`"${match[1]}"`));
        asked.add(JSON.parse(`"${match[2]}"`));
      }
    }
    expect([...asked].filter((english) => !(english in fr))).toEqual([]);
  });

  it("keeps every value a translation needs", () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(",");
    const broken = Object.entries(fr).filter(([english, french]) => names(english) !== names(french));
    expect(broken).toEqual([]);
  });
});
