import type { Metadata } from 'next';
import { LoadError } from '../../backlog/LoadError';
import { listWebSettings, WEB_SETTING_KEYS, WebConfigError, webSettingPlace, type WebSettingView } from '../../config';
import { SettingForm } from '../../settings/SettingForm';
import { PANEL_HEADING_ID, SettingsTabs } from '../../settings/SettingsTabs';
import { shownValue, sourceText } from '../../settings/setting-text';
import { listSettings, type ApiSetting } from '../../settings/settings-api';
import { chosenTab, flaggedByTab, groupHeading, tabGroups, tabHref, TABS, type TabGroup } from '../../settings/settings-tabs';
import { saveSettingAction } from '../actions';

export const dynamic = 'force-dynamic';

interface PageProps { searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  return { title: `Settings: ${chosenTab((await searchParams)['tab']).label}` };
}

interface Row { key: string; label: string; value: string; default: string; source: string; place: string }

function SettingsTable({ caption, rows }: { caption: string; rows: Row[] }) {
  return (
    <div className="table-scroll">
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
    </div>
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

/** One group on the tab: run-time settings as forms, restart settings and web settings as read-only tables. */
function Group({ entry, heading, webError }: { entry: TabGroup; heading: string | null; webError: string | null }) {
  const id = `group-${entry.group}-heading`;
  const name = groupHeading(entry.group);
  const Subheading = heading === null ? 'h3' : 'h4';
  const body = (
    <>
      {entry.runtime.length === 0 ? null : (
        <>
          <p className="muted">A saved value applies from its next use: the next poll, scan, run start, live view connection or local model request.</p>
          <div className="settings-grid">
            {entry.runtime.map((setting) => <SettingForm key={setting.key} setting={setting} action={saveSettingAction.bind(null, setting.key)} />)}
          </div>
        </>
      )}
      {entry.restart.length === 0 ? null : (
        <section aria-labelledby={`${id}-restart`}>
          <Subheading id={`${id}-restart`}>Set at start</Subheading>
          <p className="muted">Change these in the file, or in .env for the database, and restart the API.</p>
          <SettingsTable caption={`${name}: set at start`} rows={entry.restart.map(apiRow)} />
        </section>
      )}
      {entry.group !== 'web' ? null : (
        <>
          <p className="muted">Change these in the file; they apply from the next page load.</p>
          {webError === null
            ? <SettingsTable caption={name} rows={entry.web.map(webRow)} />
            : <div className="load-error" role="alert"><p><strong>The web app&apos;s settings are invalid.</strong> {webError}</p></div>}
        </>
      )}
    </>
  );
  if (heading === null) return body;
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{heading}</h3>
      {body}
    </section>
  );
}

export default async function SettingsPage({ searchParams }: PageProps) {
  const tab = chosenTab((await searchParams)['tab']);
  const list = await listSettings();
  let web: WebSettingView[] = [];
  let webError: string | null = null;
  try {
    web = listWebSettings();
  } catch (error) {
    if (!(error instanceof WebConfigError)) throw error;
    webError = error.message;
  }
  const settings = list.ok ? list.data.settings : [];
  const flagged = flaggedByTab(settings, list.ok ? list.data.file.error : null, webError,
    WEB_SETTING_KEYS.map((key) => ({ key, place: webSettingPlace(key) })));
  const groups = tabGroups(tab, settings, web);
  return (
    <div className="settings-page">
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
      <SettingsTabs current={tab.id} tabs={TABS.map((item) => ({ id: item.id, label: item.label, href: tabHref(item), flagged: flagged[item.id] ?? [] }))}>
        <section className="settings-panel" aria-labelledby={PANEL_HEADING_ID}>
          <h2 id={PANEL_HEADING_ID} tabIndex={-1}>{tab.label}</h2>
          {groups.map((entry) => (
            <Group key={entry.group} entry={entry} webError={webError} heading={groups.length > 1 ? groupHeading(entry.group) : null} />
          ))}
        </section>
      </SettingsTabs>
    </div>
  );
}
