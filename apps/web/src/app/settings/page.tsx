import type { Metadata } from 'next';
import { LoadError } from '../../backlog/LoadError';
import { listWebSettings, WebConfigError, type WebSettingView } from '../../config';
import { SettingForm } from '../../settings/SettingForm';
import { shownValue, sourceText } from '../../settings/setting-text';
import { listSettings, type ApiSetting } from '../../settings/settings-api';
import { saveSettingAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Settings' };

const GROUPS: Record<string, string> = {
  runs: 'Runs',
  discovery: 'Runs started outside the app',
  live: 'Live view',
  files: 'Run files',
  helper: 'Local model helper',
  server: 'API server',
  database: 'Database',
};

function grouped(settings: readonly ApiSetting[]): [string, ApiSetting[]][] {
  const groups = new Map<string, ApiSetting[]>();
  for (const setting of settings) groups.set(setting.group, [...(groups.get(setting.group) ?? []), setting]);
  return [...groups];
}

const headingId = (scope: string, group: string) => `${scope}-${group}-heading`;

interface Row { key: string; label: string; value: string; default: string; source: string; place: string }

function SettingsTable({ caption, rows }: { caption: string; rows: Row[] }) {
  return (
    <table className="settings-table">
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr><th scope="col">Setting</th><th scope="col">Value</th><th scope="col">Default</th><th scope="col">Source</th><th scope="col">Where to change</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}><th scope="row">{row.label}</th><td>{row.value}</td><td>{row.default}</td><td>{row.source}</td><td><code>{row.place}</code></td></tr>
        ))}
      </tbody>
    </table>
  );
}

function apiValue(setting: ApiSetting): string {
  if (setting.secret) return setting.isSet ? 'Set (hidden)' : 'Not set';
  const now = shownValue(setting);
  return setting.pending === null ? now : `${now} (${shownValue({ value: setting.pending.value, unit: setting.unit })} after a restart)`;
}

const apiRow = (setting: ApiSetting): Row => ({
  key: setting.key,
  label: setting.label,
  value: apiValue(setting),
  default: setting.secret || setting.default === null || setting.default === '' ? 'None' : shownValue({ value: setting.default, unit: setting.unit }),
  source: sourceText(setting),
  place: setting.place,
});

const webRow = (setting: WebSettingView): Row => ({
  key: setting.key,
  label: setting.label,
  value: shownValue(setting),
  default: shownValue({ value: setting.default, unit: setting.unit }),
  source: setting.source === 'file' ? 'set in the file' : 'default',
  place: setting.place,
});

export default async function SettingsPage() {
  const list = await listSettings();
  let web: WebSettingView[] | string;
  try {
    web = listWebSettings();
  } catch (error) {
    if (!(error instanceof WebConfigError)) throw error;
    web = error.message;
  }
  const settings = list.ok ? list.data.settings : [];
  return (
    <>
      <h1>Settings</h1>
      {!list.ok ? <LoadError what="the settings" message={list.message} /> : (
        <>
          <p>
            Every setting is kept in <code>{list.data.file.path}</code>
            {list.data.file.exists ? '' : ', which does not exist yet, so the defaults apply'}. A change saved here or made in
            the file by hand applies the same way.
          </p>
          {list.data.file.error === null ? null : (
            <div className="load-error" role="alert">
              <p><strong>The configuration file is invalid.</strong> The last valid values stay in effect, and the API will not
                start, until it is fixed: {list.data.file.error}</p>
            </div>
          )}
        </>
      )}
      <section aria-labelledby="runtime-heading">
        <h2 id="runtime-heading">Change while the app runs</h2>
        <p>A saved value applies from its next use: the next poll, scan, run start, live view connection or local model request.</p>
        {grouped(settings.filter((setting) => setting.scope === 'runtime')).map(([group, items]) => (
          <section key={group} aria-labelledby={headingId('runtime', group)}>
            <h3 id={headingId('runtime', group)}>{GROUPS[group] ?? group}</h3>
            {items.map((setting) => <SettingForm key={setting.key} setting={setting} action={saveSettingAction.bind(null, setting.key)} />)}
          </section>
        ))}
      </section>
      <section aria-labelledby="web-heading">
        <h2 id="web-heading">Web app</h2>
        <p>Change these in the file; they apply from the next page load.</p>
        {typeof web === 'string'
          ? <div className="load-error" role="alert"><p><strong>The web app&apos;s settings are invalid.</strong> {web}</p></div>
          : <SettingsTable caption="Web app" rows={web.map(webRow)} />}
      </section>
      <section aria-labelledby="restart-heading">
        <h2 id="restart-heading">Set at start</h2>
        <p>Change these in the file, or in .env for the database, and restart the API.</p>
        {grouped(settings.filter((setting) => setting.scope === 'restart')).map(([group, items]) => (
          <section key={group} aria-labelledby={headingId('restart', group)}>
            <h3 id={headingId('restart', group)}>{GROUPS[group] ?? group}</h3>
            <SettingsTable caption={GROUPS[group] ?? group} rows={items.map(apiRow)} />
          </section>
        ))}
      </section>
    </>
  );
}
