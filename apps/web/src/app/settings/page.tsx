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
  server: 'API server',
  database: 'Database',
};

function grouped(settings: readonly ApiSetting[]): [string, ApiSetting[]][] {
  const groups = new Map<string, ApiSetting[]>();
  for (const setting of settings) groups.set(setting.group, [...(groups.get(setting.group) ?? []), setting]);
  return [...groups];
}

const headingId = (scope: string, group: string) => `${scope}-${group}-heading`;

function StartTable({ caption, rows }: { caption: string; rows: { key: string; label: string; value: string; default: string; source: string; env: string }[] }) {
  return (
    <table className="settings-table">
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr><th scope="col">Setting</th><th scope="col">Value</th><th scope="col">Default</th><th scope="col">Source</th><th scope="col">Variable</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}><th scope="row">{row.label}</th><td>{row.value}</td><td>{row.default}</td><td>{row.source}</td><td><code>{row.env}</code></td></tr>
        ))}
      </tbody>
    </table>
  );
}

const apiRow = (setting: ApiSetting) => ({
  key: setting.key,
  label: setting.label,
  value: setting.secret ? (setting.isSet ? 'Set (hidden)' : 'Not set') : shownValue(setting),
  default: setting.secret || setting.default === null || setting.default === '' ? 'None' : shownValue({ value: setting.default, unit: setting.unit }),
  source: sourceText(setting),
  env: setting.env,
});

const webRow = (setting: WebSettingView) => ({
  key: setting.key,
  label: setting.label,
  value: shownValue(setting),
  default: shownValue({ value: setting.default, unit: setting.unit }),
  source: sourceText(setting),
  env: setting.env,
});

export default async function SettingsPage() {
  const settings = await listSettings();
  let web: WebSettingView[] | string;
  try {
    web = listWebSettings();
  } catch (error) {
    if (!(error instanceof WebConfigError)) throw error;
    web = error.message;
  }
  return (
    <>
      <h1>Settings</h1>
      <section aria-labelledby="runtime-heading">
        <h2 id="runtime-heading">Change while the app runs</h2>
        <p>A saved value applies from its next use: the next poll, scan, run start or live view connection.</p>
        {!settings.ok ? <LoadError what="the settings" message={settings.message} /> : grouped(settings.data.filter((setting) => setting.scope === 'runtime')).map(([group, items]) => (
          <section key={group} aria-labelledby={headingId('runtime', group)}>
            <h3 id={headingId('runtime', group)}>{GROUPS[group] ?? group}</h3>
            {items.map((setting) => <SettingForm key={setting.key} setting={setting} action={saveSettingAction.bind(null, setting.key)} />)}
          </section>
        ))}
      </section>
      <section aria-labelledby="restart-heading">
        <h2 id="restart-heading">Set at start</h2>
        <p>Change these in the .env file and restart the API or the web app.</p>
        {!settings.ok ? null : grouped(settings.data.filter((setting) => setting.scope === 'restart')).map(([group, items]) => (
          <section key={group} aria-labelledby={headingId('restart', group)}>
            <h3 id={headingId('restart', group)}>{GROUPS[group] ?? group}</h3>
            <StartTable caption={GROUPS[group] ?? group} rows={items.map(apiRow)} />
          </section>
        ))}
        <section aria-labelledby="restart-web-heading">
          <h3 id="restart-web-heading">Web app</h3>
          {typeof web === 'string'
            ? <div className="load-error" role="alert"><p><strong>The web app&apos;s settings are invalid.</strong> {web}</p></div>
            : <StartTable caption="Web app" rows={web.map(webRow)} />}
        </section>
      </section>
    </>
  );
}
