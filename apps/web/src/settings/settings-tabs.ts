import type { WebSettingView } from '../config';
import type { ApiSetting } from './settings-api';

/**
 * The settings page's tabs (task 015). Which tab holds a setting is data, not layout: `TABS` lists each tab and the
 * setting groups it shows, in order. A new group needs one line here (and its heading in `GROUP_HEADINGS`); a group
 * that no tab names falls into the first tab, and `test/settings-tabs.test.ts` fails until it is mapped.
 * `docs/settings.md` lists the same table.
 */

/** The web app's own settings (apps/web/src/config.ts) have no API group; they are shown as this group. */
export const WEB_GROUP = 'web';

export interface SettingsTab {
  /** The `tab` value in the page's address: `/settings?tab=local`. */
  id: string;
  label: string;
  /** Setting groups, as the API names them, plus `WEB_GROUP`. */
  groups: readonly string[];
}

export const TABS = [
  { id: 'runs', label: 'Runs', groups: ['runs'] },
  { id: 'external', label: 'External runs', groups: ['discovery'] },
  { id: 'live', label: 'Live view', groups: ['live'] },
  { id: 'files', label: 'Run files', groups: ['files'] },
  { id: 'local', label: 'Local model', groups: ['helper'] },
  { id: 'web', label: 'Web app', groups: [WEB_GROUP] },
  { id: 'server', label: 'Server and database', groups: ['server', 'database'] },
] as const satisfies readonly SettingsTab[];

export type TabId = (typeof TABS)[number]['id'];

/** A group's heading, shown when its tab holds more than one group; a group without one shows its name. */
export const GROUP_HEADINGS: Readonly<Record<string, string>> = {
  runs: 'Runs',
  discovery: 'Runs started outside the app',
  live: 'Live view',
  files: 'Run files',
  helper: 'Local model helper',
  [WEB_GROUP]: 'Web app',
  server: 'API server',
  database: 'Database',
};

export const groupHeading = (group: string) => GROUP_HEADINGS[group] ?? group;

const FIRST_TAB: SettingsTab = TABS[0];

/** The tab that shows `group`; a group no tab names goes to the first tab, so no setting is ever hidden. */
export function tabOfGroup(group: string): SettingsTab {
  return TABS.find((tab) => (tab.groups as readonly string[]).includes(group)) ?? FIRST_TAB;
}

/** The tab chosen in the address; a missing, repeated or unknown value is the first tab. */
export function chosenTab(value: string | string[] | undefined): SettingsTab {
  return TABS.find((tab) => tab.id === value) ?? FIRST_TAB;
}

export const tabHref = (tab: Pick<SettingsTab, 'id'>) => `/settings?tab=${tab.id}`;

/** One group on a tab: its run-time settings (forms), its restart settings (read-only) and, for the web group, the web settings. */
export interface TabGroup {
  group: string;
  runtime: ApiSetting[];
  restart: ApiSetting[];
  web: WebSettingView[];
}

/**
 * Sorts every setting into its tab and group: tabs in `TABS` order, groups in the tab's order, then any unmapped
 * groups (first tab only) in the order the API lists them. Settings keep the API's order within a group.
 */
export function tabGroups(tab: SettingsTab, settings: readonly ApiSetting[], web: readonly WebSettingView[]): TabGroup[] {
  const groups = new Map<string, TabGroup>(tab.groups.map((group) => [group, { group, runtime: [], restart: [], web: [] }]));
  for (const setting of settings) {
    if (tabOfGroup(setting.group).id !== tab.id) continue;
    const entry = groups.get(setting.group) ?? { group: setting.group, runtime: [], restart: [], web: [] };
    groups.set(setting.group, entry);
    entry[setting.scope].push(setting);
  }
  if (tabOfGroup(WEB_GROUP).id === tab.id) groups.get(WEB_GROUP)?.web.push(...web);
  return [...groups.values()].filter((entry) => entry.group === WEB_GROUP || entry.runtime.length + entry.restart.length > 0);
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a problem message names the setting at `place` (`api.pollIntervalMs`), not a longer name that starts with it. */
export function namesPlace(message: string, place: string): boolean {
  return new RegExp(`(?<![\\w.])${escapeRegExp(place)}(?![\\w])`).test(message);
}

/**
 * Settings that need attention on each tab, as the server knows them: those an invalid configuration file names.
 * `webError` is the web app's own problem message; when it names no web setting, the web tab still gets one mark.
 */
export function flaggedByTab(settings: readonly ApiSetting[], fileError: string | null, webError: string | null, webKeys: readonly { key: string; place: string }[]): Record<string, string[]> {
  const flagged: Record<string, string[]> = Object.fromEntries(TABS.map((tab) => [tab.id, []]));
  const mark = (tabId: string, key: string) => {
    const keys = flagged[tabId] ?? [];
    if (!keys.includes(key)) keys.push(key);
    flagged[tabId] = keys;
  };
  if (fileError !== null) {
    for (const setting of settings) if (namesPlace(fileError, setting.place)) mark(tabOfGroup(setting.group).id, setting.key);
  }
  if (webError !== null) {
    const webTab = tabOfGroup(WEB_GROUP).id;
    const named = webKeys.filter((setting) => namesPlace(webError, setting.place));
    for (const setting of named) mark(webTab, `${WEB_GROUP}.${setting.key}`);
    if (named.length === 0) mark(webTab, WEB_GROUP);
  }
  return flagged;
}

/** The marker's text alternative: "2 need attention". */
export const attentionText = (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} attention`;
