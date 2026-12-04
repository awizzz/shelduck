/*
 * The interface's language. Text is written in English in the code and looked up, as it
 * is, in the dictionary of the language in use (src/locales/<language>/), so a missing
 * translation shows the English one rather than a key. `{name}` in a text takes a value.
 */
import fr from "./locales/fr";

export type Language = "en" | "fr";
export type LanguagePreference = "auto" | Language;

export const languageNames: Record<Language, string> = { en: "English", fr: "Français" };

const dictionaries: Record<Language, Readonly<Record<string, string>>> = { en: {}, fr };

let current: Language = "en";

/** The language the system asks for, among those the app speaks; English otherwise. */
export function systemLanguage(languages: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]): Language {
  for (const tag of languages) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (base === "en" || base === "fr") return base;
  }
  return "en";
}

export function resolveLanguage(preference: LanguagePreference): Language {
  return preference === "auto" ? systemLanguage() : preference;
}

/** Switches the interface's language. The next render speaks it. */
export function setLanguage(preference: LanguagePreference): Language {
  current = resolveLanguage(preference);
  if (typeof document !== "undefined") document.documentElement.lang = current;
  return current;
}

export function language(): Language {
  return current;
}

/** `text` in the interface's language, with `{name}` filled from `values`. */
export function t(text: string, values?: Readonly<Record<string, string | number>>): string {
  const translated = current === "en" ? text : dictionaries[current][text] ?? text;
  if (!values) return translated;
  return translated.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

/** `one` or `many` after a count, both English texts looked up as {@link t} does. */
export function plural(count: number, one: string, many: string, values?: Readonly<Record<string, string | number>>): string {
  // French counts 0 and 1 as singular; English only 1.
  const singular = current === "fr" ? Math.abs(count) < 2 : count === 1;
  return t(singular ? one : many, { count, ...values });
}
