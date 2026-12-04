import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import Keys from "./Keys";
import { t } from "../i18n";

export interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  icon?: ReactNode;
  detail?: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
  /** What Shift+Enter does instead, and its name in the footer. */
  alternate?: { label: string; run: () => void };
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
  placeholder?: string;
  empty?: string;
  /** Commands made from what's typed, listed first (a server to connect to, say). */
  fromQuery?: (query: string) => PaletteCommand[];
  /** Lists this many results at most. */
  limit?: number;
  /** The labels are code (commands), set in the terminal's typeface. */
  code?: boolean;
}

export interface Match {
  command: PaletteCommand;
  score: number;
  positions: number[];
}

/** Subsequence match on the label (then keywords) that favors word starts and consecutive letters. */
export function matchCommand(command: PaletteCommand, query: string): Match | null {
  if (!query) return { command, score: 0, positions: [] };
  const label = command.label.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of query) {
    const index = label.indexOf(char, from);
    if (index < 0) {
      const haystack = `${command.group} ${command.keywords ?? ""} ${command.detail ?? ""}`.toLowerCase();
      return query.split(/\s+/).every((word) => haystack.includes(word) || label.includes(word))
        ? { command, score: -100, positions: [] }
        : null;
    }
    const wordStart = index === 0 || label[index - 1] === " ";
    score += (wordStart ? 8 : 1) + (positions.at(-1) === index - 1 ? 5 : 0) - Math.min(index - from, 6) * 0.5;
    positions.push(index);
    from = index + 1;
  }
  return { command, score, positions };
}

function Highlight({ text, positions }: { text: string; positions: number[] }) {
  if (!positions.length) return <>{text}</>;
  const marked = new Set(positions);
  return <>{[...text].map((char, index) => marked.has(index) ? <mark key={index}>{char}</mark> : <Fragment key={index}>{char}</Fragment>)}</>;
}

export default function CommandPalette({ open, commands, onClose, placeholder = t("Type a command"), empty = t("No matching command"), fromQuery, limit, code = false }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Focus before the next keystroke arrives so fast typing never lands in the terminal.
  useLayoutEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus();
  }, [open]);

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matches = commands.map((command) => matchCommand(command, normalized)).filter((item): item is Match => item !== null);
    const sorted = normalized ? matches.sort((a, b) => b.score - a.score) : matches;
    const typed = fromQuery?.(query).map((command): Match => ({ command, score: Infinity, positions: [] })) ?? [];
    return [...typed, ...sorted].slice(0, limit);
  }, [commands, fromQuery, limit, query]);

  useEffect(() => setActiveIndex(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  const grouped = !query.trim();
  const runAt = (index: number, alternate = false) => {
    const command = results[index]?.command;
    if (!command) return;
    onClose();
    if (alternate && command.alternate) command.alternate.run();
    else command.run();
  };
  const alternate = results[activeIndex]?.command.alternate;

  return (
    <div className="overlay overlay--palette" role="presentation" onMouseDown={onClose}>
      <section className={`palette ${code ? "palette--code" : ""}`} role="dialog" aria-modal="true" aria-label={t("Command palette")} onMouseDown={(event) => event.stopPropagation()}>
        <div className="palette__search">
          <Search size={16} strokeWidth={1.8} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            placeholder={placeholder}
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[activeIndex] ? `palette-${results[activeIndex].command.id}` : undefined}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); onClose(); }
              else if (event.key === "ArrowDown") { event.preventDefault(); setActiveIndex((index) => Math.min(results.length - 1, index + 1)); }
              else if (event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((index) => Math.max(0, index - 1)); }
              else if (event.key === "PageDown") { event.preventDefault(); setActiveIndex((index) => Math.min(results.length - 1, index + 8)); }
              else if (event.key === "PageUp") { event.preventDefault(); setActiveIndex((index) => Math.max(0, index - 8)); }
              else if (event.key === "Enter") { event.preventDefault(); runAt(activeIndex, event.shiftKey); }
            }}
          />
        </div>
        <div className="palette__results" id="palette-results" role="listbox" ref={listRef}>
          {results.map(({ command, positions }, index) => (
            <Fragment key={command.id}>
              {grouped && command.group !== results[index - 1]?.command.group && <div className="palette__group" role="presentation">{command.group}</div>}
              <div
                id={`palette-${command.id}`}
                data-index={index}
                role="option"
                aria-selected={index === activeIndex}
                className={`palette__item ${index === activeIndex ? "is-active" : ""}`}
                onMouseMove={() => index !== activeIndex && setActiveIndex(index)}
                onClick={() => runAt(index)}
              >
                <span className="palette__icon">{command.icon}</span>
                <span className="palette__label">
                  <Highlight text={command.label} positions={positions} />
                  {command.detail && <small>{command.detail}</small>}
                </span>
                {command.shortcut && <Keys shortcut={command.shortcut} subtle />}
              </div>
            </Fragment>
          ))}
          {results.length === 0 && <div className="palette__empty">{empty}</div>}
        </div>
        <footer className="palette__footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> {t("to navigate")}</span>
          <span><kbd><CornerDownLeft size={10} /></kbd> {t("to run")}</span>
          {alternate && <span><kbd>Shift</kbd><kbd><CornerDownLeft size={10} /></kbd> {t("to {action}", { action: alternate.label })}</span>}
          <span><kbd>Esc</kbd> {t("to close")}</span>
        </footer>
      </section>
    </div>
  );
}
