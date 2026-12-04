// The pieces every settings page is made of: groups, rows and switches, which hide
// themselves when the search box doesn't match them.
import { createContext, useContext, type ReactNode } from "react";

export const SearchContext = createContext<{ words: string[]; group: string; groupMatches: boolean }>({ words: [], group: "", groupMatches: false });

export const matchesAll = (words: string[], ...texts: (string | undefined)[]) => {
  const haystack = texts.filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
};

export function Row({ label, description, children, stacked = false, error = false }: { label: string; description?: string; children?: ReactNode; stacked?: boolean; error?: boolean }) {
  const search = useContext(SearchContext);
  const match = search.words.length > 0 && (search.groupMatches || matchesAll(search.words, search.group, label, description));
  return (
    <div className={`row ${stacked ? "row--stacked" : ""} ${match ? "row--match" : ""}`}>
      <div className="row__text">
        <span className="row__label">{label}</span>
        {description && <span className={`row__description ${error ? "row__description--error" : ""}`} role={error ? "alert" : undefined}>{description}</span>}
      </div>
      <div className="row__control">{children}</div>
    </div>
  );
}

export function Group({ title, description, children }: { title?: string; description?: string; children: ReactNode }) {
  const { words } = useContext(SearchContext);
  const groupMatches = words.length > 0 && matchesAll(words, title, description);
  return (
    <SearchContext.Provider value={{ words, group: title ?? "", groupMatches }}>
      <section className={`group ${words.length && !groupMatches ? "is-filtered" : ""}`}>
        {title && <h3 className="group__title">{title}</h3>}
        {description && <p className="group__description">{description}</p>}
        <div className="group__rows">{children}</div>
      </section>
    </SearchContext.Provider>
  );
}

export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button className="switch" type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="switch__thumb" />
    </button>
  );
}
