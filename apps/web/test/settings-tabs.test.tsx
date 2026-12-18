import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SETTING_KEYS, settingPlace, settingSpec } from '../../api/src/config';
import { WEB_SETTING_KEYS, WEB_SETTINGS, webSettingPlace, type WebSettingView } from '../src/config';
import type { FormAction, FormState } from '../src/forms/form-state';
import { SettingForm } from '../src/settings/SettingForm';
import type { ApiSetting } from '../src/settings/settings-api';
import { SettingsTabs } from '../src/settings/SettingsTabs';
import { attentionText, chosenTab, flaggedByTab, namesPlace, tabGroups, tabOfGroup, TABS, WEB_GROUP } from '../src/settings/settings-tabs';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
});

/** Every API setting, shaped as `GET /settings` returns it, from the API's own configuration module. */
const apiSettings: ApiSetting[] = SETTING_KEYS.map((key) => {
  const spec = settingSpec(key);
  return {
    key, label: spec.label, unit: spec.unit, group: spec.group, scope: spec.scope, kind: spec.kind, env: spec.env ?? null,
    place: settingPlace(key), min: null, max: null, choices: null, secret: spec.secret ?? false, isSet: false,
    value: spec.default, default: spec.default, source: 'default', pending: null, changedAt: null, changedBy: null, fallback: null,
  };
});

const webSettings: WebSettingView[] = WEB_SETTING_KEYS.map((key) => ({
  key, label: WEB_SETTINGS[key].label, unit: WEB_SETTINGS[key].unit, place: webSettingPlace(key), min: WEB_SETTINGS[key].min,
  max: WEB_SETTINGS[key].max, value: WEB_SETTINGS[key].default, default: WEB_SETTINGS[key].default, source: 'default',
}));

/** Every setting key on every tab, web settings prefixed, in the order the tabs show them. */
function keysByTab(settings: readonly ApiSetting[]): Map<string, string[]> {
  return new Map(TABS.map((tab) => [tab.id, tabGroups(tab, settings, webSettings).flatMap((entry) => [
    ...entry.runtime.map((setting) => setting.key),
    ...entry.restart.map((setting) => setting.key),
    ...entry.web.map((setting) => `${WEB_GROUP}.${setting.key}`),
  ])]));
}

describe('settings tabs mapping', () => {
  it('maps every group the API has to a tab, and each group to one tab only', () => {
    const groups = new Set(apiSettings.map((setting) => setting.group));
    for (const group of groups) {
      expect(TABS.filter((tab) => (tab.groups as readonly string[]).includes(group)), `group ${group}`).toHaveLength(1);
    }
    expect(TABS.filter((tab) => (tab.groups as readonly string[]).includes(WEB_GROUP))).toHaveLength(1);
    expect(new Set(TABS.map((tab) => tab.id)).size).toBe(TABS.length);
  });

  it('shows every API and web setting on exactly one tab, and no tab is empty', () => {
    const shown = [...keysByTab(apiSettings).values()];
    const all = shown.flat();
    const expected = [...SETTING_KEYS, ...WEB_SETTING_KEYS.map((key) => `${WEB_GROUP}.${key}`)];
    expect([...all].sort()).toEqual([...expected].sort());
    expect(new Set(all).size).toBe(all.length);
    for (const keys of shown) expect(keys.length).toBeGreaterThan(0);
  });

  it('shows a group no tab names on the first tab, so no setting is lost', () => {
    const extra: ApiSetting = { ...apiSettings[0]!, key: 'newSetting', group: 'new-group' };
    expect(tabOfGroup('new-group').id).toBe(TABS[0].id);
    expect(keysByTab([...apiSettings, extra]).get(TABS[0].id)).toContain('newSetting');
  });

  it('puts a restart setting of a run-time group on the same tab, as a read-only row', () => {
    const runs = tabGroups(chosenTab('runs'), apiSettings, webSettings);
    expect(runs.flatMap((entry) => entry.restart.map((setting) => setting.key))).toEqual(['runtimeEntry']);
  });

  it('opens the first tab for a missing, repeated or unknown tab value', () => {
    expect(chosenTab(undefined).id).toBe(TABS[0].id);
    expect(chosenTab('nope').id).toBe(TABS[0].id);
    expect(chosenTab(['local', 'web']).id).toBe(TABS[0].id);
    expect(chosenTab('local').label).toBe('Local model');
  });
});

describe('attention markers known on the server', () => {
  it('marks the tab of each setting an invalid file names, and no other', () => {
    const flagged = flaggedByTab(apiSettings, '/x/backlog.config.json: api.pollIntervalMs: must be a whole number; api.helperUrl: bad', null, []);
    expect(flagged['runs']).toEqual(['pollIntervalMs']);
    expect(flagged['local']).toEqual(['helperUrl']);
    expect(flagged['live']).toEqual([]);
  });

  it('does not take a longer name for a setting that starts the same way', () => {
    expect(namesPlace('api.pollIntervalMsX is not a setting of the file', 'api.pollIntervalMs')).toBe(false);
    expect(namesPlace('xapi.pollIntervalMs: bad', 'api.pollIntervalMs')).toBe(false);
    expect(namesPlace('api.pollIntervalMs: bad', 'api.pollIntervalMs')).toBe(true);
  });

  it('marks the web tab when the web settings are invalid, once when no setting is named', () => {
    const keys = WEB_SETTING_KEYS.map((key) => ({ key, place: webSettingPlace(key) }));
    expect(flaggedByTab([], null, 'web.apiTimeoutMs must be a whole number', keys)['web']).toEqual(['web.apiTimeoutMs']);
    expect(flaggedByTab([], null, 'not valid JSON', keys)['web']).toEqual([WEB_GROUP]);
  });

  it('writes the marker text with a count', () => {
    expect(attentionText(1)).toBe('1 needs attention');
    expect(attentionText(3)).toBe('3 need attention');
  });
});

const setting = (key: string, label: string, value: number | null): ApiSetting => ({
  ...apiSettings.find((entry) => entry.key === key)!, label, unit: '', value,
});

const tabs = [
  { id: 'runs', label: 'Runs', href: '/settings?tab=runs', flagged: [] },
  { id: 'local', label: 'Local model', href: '/settings?tab=local', flagged: ['helperUrl'] },
];

describe('SettingsTabs', () => {
  it('marks the current tab and counts a server-known problem on another tab, with a text alternative', () => {
    render(<SettingsTabs tabs={tabs} current="runs"><p>panel</p></SettingsTabs>);
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Runs' }).getAttribute('aria-current')).toBe('page');
    const local = screen.getByRole('link', { name: /^Local model ?, 1 needs attention$/ });
    expect(local.getAttribute('aria-current')).toBeNull();
  });

  it('counts a field error on the current tab without a reload', async () => {
    let answer: FormState = { status: 'error', errors: { value: 'must be a whole number' }, values: { value: 'x' } };
    const action = vi.fn<FormAction>(() => Promise.resolve(answer));
    render(
      <SettingsTabs tabs={tabs} current="runs">
        <SettingForm setting={setting('pollIntervalMs', 'Polling', 500)} action={action} />
      </SettingsTabs>,
    );
    fireEvent.change(screen.getByLabelText('Polling'), { target: { value: 'x' } });
    await act(() => { fireEvent.click(screen.getByRole('button', { name: 'Save: Polling' })); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByRole('link', { name: /^Runs ?, 1 needs attention$/ })).toBeTruthy());
    answer = { status: 'saved', errors: {}, message: 'Saved.', values: {} };
    fireEvent.change(screen.getByLabelText('Polling'), { target: { value: '500' } });
    await act(() => { fireEvent.click(screen.getByRole('button', { name: 'Save: Polling' })); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Runs' })).toBeTruthy());
  });

  it('asks before leaving a tab with an unsaved field, and lets the owner stay or discard', async () => {
    // jsdom has no modal dialogs; open and close are enough to check what the dialog says and does.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
    render(
      <SettingsTabs tabs={tabs} current="runs">
        <SettingForm setting={setting('pollIntervalMs', 'Polling', 500)} action={vi.fn<FormAction>()} />
        <SettingForm setting={setting('scanIntervalMs', 'Scanning', 5000)} action={vi.fn<FormAction>()} />
      </SettingsTabs>,
    );
    // Nothing typed: the tab link just navigates.
    expect(fireEvent.click(screen.getByRole('link', { name: /Local model/ }))).toBe(true);

    fireEvent.input(screen.getByLabelText('Scanning'), { target: { value: '7000' } });
    expect(fireEvent.click(screen.getByRole('link', { name: /Local model/ }))).toBe(false);
    const dialog = await screen.findByRole('dialog', { name: 'Discard unsaved changes in Scanning?' });
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /Local model/ }));

    fireEvent.click(screen.getByRole('link', { name: /Local model/ }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(push).toHaveBeenCalledWith('/settings?tab=local');

    // Typed back to the saved value: no longer unsaved.
    push.mockClear();
    fireEvent.input(screen.getByLabelText('Scanning'), { target: { value: '5000' } });
    expect(fireEvent.click(screen.getByRole('link', { name: /Local model/ }))).toBe(true);
  });

  it('sets the browser prompt for closing or reloading only while a field is unsaved', () => {
    render(
      <SettingsTabs tabs={tabs} current="runs">
        <SettingForm setting={setting('pollIntervalMs', 'Polling', 500)} action={vi.fn<FormAction>()} />
      </SettingsTabs>,
    );
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    fireEvent.input(screen.getByLabelText('Polling'), { target: { value: '900' } });
    expect(leave()).toBe(true);
  });
});

describe('SettingForm', () => {
  it('keeps the form\'s reset() usable when Use default is shown, as React resets the form after every save', () => {
    const { container } = render(<SettingForm setting={{ ...setting('pollIntervalMs', 'Polling', 900), source: 'file' }} action={vi.fn<FormAction>()} />);
    expect(screen.getByRole('button', { name: 'Use default: Polling' })).toBeTruthy();
    expect(typeof container.querySelector('form')?.reset).toBe('function');
  });
});
