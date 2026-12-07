import { useCallback, useEffect, useState } from "react";
import { service, type Account } from "../cloud";
import { language, plural, t } from "../i18n";
import { Group, Row } from "./settingsParts";

interface Usage {
  days: number;
  rows: Array<{ metric: string; value: string; count: number }>;
  daily: Array<{ day: string; count: number }>;
}

interface Report {
  report: number;
  id: string;
  name: string;
  reason: string;
  at: number;
}

interface Listed {
  id: string;
  name: string;
  author: string;
  version: string;
  installs: number;
}

const DAYS = 30;
const metricTitles: Record<string, string> = { version: "Versions", os: "Systems", arch: "Processors", language: "Languages", feature: "Features turned on" };

/** The last `DAYS` days, oldest first, with the count of each (0 when nobody reported). */
function lastDays(daily: Usage["daily"], today = new Date()): Array<{ day: string; count: number }> {
  const counts = new Map(daily.map((row) => [row.day, row.count]));
  return Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (DAYS - 1 - index)));
    const day = date.toISOString().slice(0, 10);
    return { day, count: counts.get(day) ?? 0 };
  });
}

/** Computers that sent their counts each day, as bars, the day's number on hover. */
function DailyBars({ days }: { days: Array<{ day: string; count: number }> }) {
  const highest = Math.max(1, ...days.map((day) => day.count));
  const format = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { day: "numeric", month: "short" });
  return (
    <figure className="admin-chart">
      <div className="admin-chart__bars" role="img" aria-label={t("Computers that sent statistics each day, over the last {days} days", { days: DAYS })}>
        {days.map((day) => (
          <div key={day.day} className="admin-chart__slot" title={t("{day}: {computers}", { day: format(day.day), computers: plural(day.count, "{count} computer", "{count} computers") })}>
            <div className="admin-chart__bar" style={{ height: `${(day.count / highest) * 100}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="admin-chart__axis"><span>{format(days[0]!.day)}</span><span>{format(days.at(-1)!.day)}</span></figcaption>
    </figure>
  );
}

/** Settings > Service, for the people who run Shelduck's service: usage, reports, extensions. */
export default function AdminPage({ account }: { account: Account }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [reports, setReports] = useState<Report[]>([]);
  const [extensions, setExtensions] = useState<Listed[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(() => {
    const failed = (error: unknown) => setProblem(t(error instanceof Error ? error.message : String(error)));
    service<Usage>("GET", `/admin/usage?days=${DAYS}`, { token: account.token }).then(setUsage).catch(failed);
    service<{ reports: Report[] }>("GET", "/admin/reports", { token: account.token }).then((answer) => setReports(answer.reports)).catch(failed);
    service<{ extensions: Listed[] }>("GET", "/extensions", { token: account.token }).then((answer) => setExtensions(answer.extensions)).catch(failed);
  }, [account.token]);
  useEffect(load, [load]);

  const remove = (id: string) => {
    service("DELETE", `/extensions/${id}`, { token: account.token })
      .then(() => {
        setRemoving(null);
        load();
      })
      .catch((error: unknown) => setProblem(t(error instanceof Error ? error.message : String(error))));
  };
  const dismiss = (report: number) => {
    service("DELETE", `/admin/reports/${report}`, { token: account.token })
      .then(() => setReports((current) => current.filter((item) => item.report !== report)))
      .catch((error: unknown) => setProblem(t(error instanceof Error ? error.message : String(error))));
  };

  const days = usage ? lastDays(usage.daily) : [];
  const latest = days.at(-1)?.count ?? 0;
  const yesterday = days.at(-2)?.count ?? 0;
  const reportsTotal = usage?.daily.reduce((total, day) => total + day.count, 0) ?? 0;
  const byMetric = new Map<string, Usage["rows"]>();
  for (const row of usage?.rows ?? []) byMetric.set(row.metric, [...(byMetric.get(row.metric) ?? []), row]);
  const when = (at: number) => new Date(at).toLocaleDateString(language(), { day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      {problem && <Group><Row label={problem} error /></Group>}

      <Group title={t("Usage")} description={t("From the computers whose owners said yes to statistics. Each sends once a day, so a day's count is how many of them used Shelduck.")}>
        <div className="admin-usage">
          <div className="admin-usage__figures">
            <p><strong>{yesterday}</strong><span>{t("yesterday")}</span></p>
            <p><strong>{latest}</strong><span>{t("today, so far")}</span></p>
          </div>
          {usage && <DailyBars days={days} />}
        </div>
        {[...byMetric.entries()].map(([metric, rows]) => (
          <Row key={metric} label={t(metricTitles[metric] ?? metric)} stacked>
            <ul className="admin-breakdown">
              {rows.slice(0, 8).map((row) => {
                const share = reportsTotal ? Math.round((row.count / reportsTotal) * 100) : 0;
                return (
                  <li key={row.value}>
                    <span className="admin-breakdown__name">{row.value}</span>
                    <span className="admin-breakdown__track"><span style={{ width: `${share}%` }} /></span>
                    <span className="admin-breakdown__share">{share} %</span>
                  </li>
                );
              })}
            </ul>
          </Row>
        ))}
        {usage && byMetric.size === 0 && <Row label={t("Nobody has sent statistics yet.")} />}
      </Group>

      <Group title={t("Reports")} description={reports.length ? undefined : t("Nobody has reported an extension.")}>
        {reports.map((report) => (
          <Row key={report.report} label={`${report.name} (${report.id})`} description={`${when(report.at)} · ${report.reason}`}>
            <div className="button-row">
              <button className="button" type="button" onClick={() => dismiss(report.report)}>{t("Dismiss")}</button>
              <button className="button button--danger" type="button" onClick={() => remove(report.id)}>{t("Remove the extension")}</button>
            </div>
          </Row>
        ))}
      </Group>

      <Group title={t("Extensions")} description={plural(extensions.length, "{count} extension in the registry", "{count} extensions in the registry")}>
        {extensions.map((extension) => (
          <Row key={extension.id} label={`${extension.name} ${extension.version}`} description={`${t("by {author}", { author: extension.author })} · ${plural(extension.installs, "{count} install", "{count} installs")}`}>
            {removing === extension.id
              ? <div className="button-row"><button className="button" type="button" onClick={() => setRemoving(null)}>{t("Cancel")}</button><button className="button button--danger" type="button" onClick={() => remove(extension.id)}>{t("Remove")}</button></div>
              : <button className="button" type="button" onClick={() => setRemoving(extension.id)}>{t("Remove…")}</button>}
          </Row>
        ))}
      </Group>
    </>
  );
}
