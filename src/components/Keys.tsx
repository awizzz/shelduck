import { t } from "../i18n";
import { shortcutKeys } from "../keys";

/** A key as its keycap reads in the interface's language (Shift is "Maj" on a French keyboard). */
const keycap = (key: string) => (key === "Shift" ? t("Shift") : key);

export default function Keys({ shortcut, subtle = false }: { shortcut: string; subtle?: boolean }) {
  if (!shortcut) return null;
  return (
    <span className={`keys ${subtle ? "keys--subtle" : ""}`} aria-label={shortcut.split("+").map(keycap).join("+")}>
      {shortcutKeys(shortcut).map((key, index) => <kbd key={`${key}-${index}`}>{keycap(key)}</kbd>)}
    </span>
  );
}
