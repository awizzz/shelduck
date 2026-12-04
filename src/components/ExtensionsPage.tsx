import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { service, type Account } from "../cloud";
import { checkPackage, permissionLabels, permissionsOf, type ExtensionPackage, type InstalledExtension } from "../extensions";
import { plural, t } from "../i18n";
import { Group, Row, Switch } from "./settingsParts";

/** An extension as the registry lists it. */
interface Listed {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  kinds: string[];
  permissions: string[];
  installs: number;
}

const kindNames: Record<string, string> = { themes: "Themes", savedCommands: "Saved commands", highlights: "Highlights", plugin: "Plugin" };

const newer = (a: string, b: string) => {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let index = 0; index < 3; index++) if ((x[index] ?? 0) !== (y[index] ?? 0)) return (x[index] ?? 0) > (y[index] ?? 0);
  return false;
};

export interface ExtensionsPageProps {
  installed: InstalledExtension[];
  account: Account | null;
  logs: ReadonlyMap<string, string[]>;
  onInstall: (extension: ExtensionPackage, author: string) => void;
  onUninstall: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
}

/** Settings > Extensions: what's installed, the registry, and publishing one. */
export default function ExtensionsPage({ installed, account, logs, onInstall, onUninstall, onToggle }: ExtensionsPageProps) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Listed[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // An extension that runs code waits here until its permissions are agreed to.
  const [asking, setAsking] = useState<{ extension: ExtensionPackage; author: string } | null>(null);
  const [latest, setLatest] = useState<ReadonlyMap<string, Listed>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [reporting, setReporting] = useState<{ id: string; reason: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      service<{ extensions: Listed[] }>("GET", `/extensions?q=${encodeURIComponent(query.trim())}`)
        .then(({ extensions }) => {
          setFound(extensions);
          setProblem(null);
        })
        .catch((error: unknown) => setProblem(t(error instanceof Error ? error.message : String(error))));
    }, query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [query]);

  const installedIds = installed.map((extension) => extension.id).join(",");
  useEffect(() => {
    if (!installedIds) return;
    void Promise.all(installedIds.split(",").map((id) => service<Listed>("GET", `/extensions/${id}`).catch(() => null)))
      .then((answers) => setLatest(new Map(answers.flatMap((answer) => (answer ? [[answer.id, answer] as const] : [])))));
  }, [installedIds]);

  const fetchAndInstall = async (id: string, author: string) => {
    setBusy(id);
    setMessage(null);
    try {
      const { package: received } = await service<{ package: unknown }>("GET", `/extensions/${id}/package`);
      const extension = checkPackage(received);
      if (typeof extension === "string") throw new Error(extension);
      if (extension.plugin) setAsking({ extension, author });
      else {
        onInstall(extension, author);
        setMessage(t("Installed {name}.", { name: extension.name }));
      }
    } catch (error) {
      setMessage(t(error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(null);
    }
  };

  const sendReport = () => {
    if (!reporting?.reason.trim()) return;
    const { id, reason } = reporting;
    setReporting(null);
    service("POST", `/extensions/${id}/report`, { body: { reason } })
      .then(() => setMessage(t("Thanks. The people who run Shelduck will look at it.")))
      .catch((error: unknown) => setMessage(t(error instanceof Error ? error.message : String(error))));
  };

  const publish = async () => {
    if (!account) return;
    setMessage(null);
    try {
      const folder = await invoke<unknown>("read_extension_folder");
      if (!folder) return;
      const published = await service<{ id: string; version: string }>("POST", "/extensions", { token: account.token, body: { package: folder } });
      setMessage(t("Published {id} {version}.", published));
      setQuery("");
    } catch (error) {
      setMessage(t(error instanceof Error ? error.message : String(error)));
    }
  };

  const describe = (kinds: string[]) => kinds.map((kind) => t(kindNames[kind] ?? kind)).join(", ");

  return (
    <>
      {asking && (
        <Group title={t("This extension runs code")} description={t("{name} by {author} comes with a plugin. It runs apart from the terminal and can only do what you allow here; it can't read your files or reach the internet.", { name: asking.extension.name, author: asking.author })}>
          {permissionsOf(asking.extension).length
            ? permissionsOf(asking.extension).map((permission) => <Row key={permission} label={t(permissionLabels[permission])} />)
            : <Row label={t("It asks for nothing more.")} />}
          <Row label={t("Install it?")}>
            <div className="button-row">
              <button className="button" type="button" onClick={() => setAsking(null)}>{t("Cancel")}</button>
              <button className="button button--primary" type="button" onClick={() => { onInstall(asking.extension, asking.author); setMessage(t("Installed {name}.", { name: asking.extension.name })); setAsking(null); }}>{t("Allow and install")}</button>
            </div>
          </Row>
        </Group>
      )}

      <Group title={t("Installed")} description={message ?? undefined}>
        {installed.length === 0 && <Row label={t("No extensions yet")} description={t("Themes, saved commands, highlights and plugins people made for Shelduck. Find some below.")} />}
        {installed.map((extension) => {
          const update = latest.get(extension.id);
          const log = logs.get(extension.id);
          return (
            <Row key={extension.id} label={`${extension.name} ${extension.version}`} description={[extension.description, extension.package.plugin ? t("Plugin: {permissions}", { permissions: extension.permissions.map((permission) => t(permissionLabels[permission]).toLowerCase()).join(", ") || t("no permissions") }) : "", log?.length ? t("Last message: {text}", { text: log.at(-1)! }) : ""].filter(Boolean).join(" · ")}>
              <div className="button-row">
                {update && newer(update.version, extension.version) && <button className="button" type="button" disabled={busy === extension.id} onClick={() => void fetchAndInstall(extension.id, extension.author)}>{t("Update to {version}", { version: update.version })}</button>}
                {extension.package.plugin && <Switch label={t("Run {name}", { name: extension.name })} checked={extension.enabled} onChange={(value) => onToggle(extension.id, value)} />}
                <button className="button" type="button" onClick={() => onUninstall(extension.id)}>{t("Uninstall")}</button>
              </div>
            </Row>
          );
        })}
      </Group>

      <Group title={t("Find extensions")} description={problem ?? undefined}>
        <div className="extensions__search">
          <Search size={15} strokeWidth={1.8} aria-hidden="true" />
          <input className="field" value={query} placeholder={t("Search by name, author or what it does")} aria-label={t("Search extensions")} spellCheck={false} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {found?.length === 0 && <Row label={query ? t("Nothing matches “{query}”.", { query }) : t("Nobody has published one yet. Yours could be the first.")} />}
        {found?.map((item) => {
          const here = installed.find((extension) => extension.id === item.id);
          if (reporting?.id === item.id) {
            return (
              <Row key={item.id} label={t("What's wrong with {name}?", { name: item.name })} stacked>
                <form className="extensions__report" onSubmit={(event) => { event.preventDefault(); sendReport(); }}>
                  <input className="field" value={reporting.reason} maxLength={1000} autoFocus placeholder={t("It sends my commands somewhere, it breaks the terminal…")} onChange={(event) => setReporting({ id: item.id, reason: event.target.value })} />
                  <button className="button" type="button" onClick={() => setReporting(null)}>{t("Cancel")}</button>
                  <button className="button button--primary" type="submit" disabled={!reporting.reason.trim()}>{t("Send")}</button>
                </form>
              </Row>
            );
          }
          return (
            <Row key={item.id} label={item.name} description={`${item.description} · ${t("by {author}", { author: item.author })} · ${describe(item.kinds)} · ${plural(item.installs, "{count} install", "{count} installs")}`}>
              <div className="button-row">
                <button className="button button--link" type="button" onClick={() => setReporting({ id: item.id, reason: "" })}>{t("Report")}</button>
                {here
                  ? <button className="button" type="button" disabled>{t("Already installed")}</button>
                  : <button className="button button--primary" type="button" disabled={busy === item.id} onClick={() => void fetchAndInstall(item.id, item.author)}>{t("Install")}</button>}
              </div>
            </Row>
          );
        })}
      </Group>

      <Group title={t("Make one")} description={t("A folder with an extension.json, and a JavaScript file for a plugin. The README of Shelduck's repository shows what goes in them.")}>
        <Row label={t("Publish an extension")} description={account ? t("It's listed at once, under your GitHub name. A new version replaces the old one.") : t("Sign in on the Account page first.")}>
          <button className="button" type="button" disabled={!account || !isTauri()} onClick={() => void publish()}>{t("Choose its folder…")}</button>
        </Row>
      </Group>
    </>
  );
}
