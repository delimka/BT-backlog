import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import axe from 'axe-core';

// The settings page (task 012): every setting listed with its value, default and source; a run-time value saved
// into the configuration file with who and when, used by the next run without a restart, and set back to its default;
// a hand edit of the file shown without a restart. Tabs (task 015): one tab at a time with its own address, saving
// keeps the tab, a prompt before unsaved values are dropped, attention markers, axe on every tab and at 360 px.
const requireApi = createRequire(__filename);
const fixtures = dirname(requireApi.resolve('../../../api/test/fixtures/browser-api.mjs'));
const { startBrowserApi } = requireApi('../../../api/test/fixtures/browser-api.mjs') as {
  startBrowserApi: (port: number, fixtureDirectory: string) => Promise<{ repository: string; configFile: string; close(): Promise<void> }>;
};
declare global { interface Window { axe: typeof axe } }
const API = 'http://127.0.0.1:3101';
const THRESHOLD = 'Usage threshold for switching provider (%)';
const TABS = [
  { id: 'runs', label: 'Runs' },
  { id: 'external', label: 'External runs' },
  { id: 'live', label: 'Live view' },
  { id: 'files', label: 'Run files' },
  { id: 'local', label: 'Local model' },
  { id: 'web', label: 'Web app' },
  { id: 'server', label: 'Server and database' },
];
/** A tab link with its marker; Chromium puts a space before the comma, as the marker is its own flex item. */
const marked = (label: string, count: number) => new RegExp(`^${label} ?, ${count} needs? attention$`);
let server: Awaited<ReturnType<typeof startBrowserApi>>;
let started: { id: string; runDirectory: string } | undefined;

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run()).violations);
  expect(violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([]);
}

test.beforeAll(async () => {
  server = await startBrowserApi(3101, fixtures);
});

test.afterAll(async () => {
  if (started !== undefined) {
    // Release the fake runtime and wait for it to end, so its folder can be removed.
    writeFileSync(join(started.runDirectory, 'continue'), 'go');
    await expect.poll(async () => ((await (await fetch(`${API}/runs/${started!.id}`)).json()) as { status: string }).status,
      { timeout: 20_000 }).not.toBe('running');
  }
  await server?.close();
});

const fileApi = () => (JSON.parse(readFileSync(server.configFile, 'utf8')) as { api: Record<string, unknown> }).api;

test('lists every setting, saves a run-time value into the file with who and when, the next run uses it, and it can be reset', async ({ page, request }) => {
  await page.goto('/settings?tab=server');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByText(`Every setting is kept in ${server.configFile}`)).toBeVisible();
  const atStart = page.getByRole('region', { name: 'Database' });
  await expect(atStart.getByRole('row', { name: /Database password/ })).toContainText('Set (hidden)');
  await expect(atStart.getByRole('row', { name: /Database password/ })).toContainText('POSTGRES_PASSWORD');
  await expect(atStart.getByRole('row', { name: /Database connections/ })).toContainText('api.databasePoolSize');
  await page.getByRole('link', { name: 'Web app' }).click();
  await expect(page.getByRole('region', { name: 'Web app' }).getByRole('row', { name: /Time an API call may take/ })).toContainText('5000 ms');
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  // Not set by default: the threshold comes from the agent profile, or without one from the runtime.
  const field = page.getByLabel(THRESHOLD);
  await expect(field).toHaveValue('');
  const form = page.locator('form', { has: page.getByLabel(THRESHOLD) });
  await expect(form).toContainText('Now: Not set, default. The runtime\'s default threshold applies.');
  await checkAxe(page);

  await field.fill('150');
  await page.getByRole('button', { name: `Save: ${THRESHOLD.replace(' (%)', '')}` }).click();
  await expect(page.getByRole('alert', { name: 'Fix the following and try again:' })).toContainText('must be a whole number from 1 to 100');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  // The error marks its tab, with a count in words, without a reload.
  await expect(page.getByRole('link', { name: marked('Runs', 1) })).toHaveAttribute('aria-current', 'page');
  await checkAxe(page);

  await field.fill('70');
  await page.getByRole('button', { name: `Save: ${THRESHOLD.replace(' (%)', '')}` }).click();
  await expect(page.getByText('Saved. It applies from its next use, without a restart.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Runs', exact: true })).toBeVisible();
  await expect(form).toContainText('Now: 70 %, set in the file.');
  await expect(form).toContainText('Last changed by owner on');
  expect(fileApi()).toMatchObject({ quotaThresholdPercent: 70 });

  // The next run takes the new threshold, with no restart in between.
  const project = await request.post(`${API}/projects`, { data: { name: 'Settings run', repositoryPath: server.repository }, timeout: 5000 });
  const projectId = ((await project.json()) as { id: string }).id;
  const task = await request.post(`${API}/tasks`, { data: { projectId, title: 'Uses the saved threshold', role: 'developer' }, timeout: 5000 });
  const taskId = ((await task.json()) as { id: string }).id;
  const response = await request.post(`${API}/tasks/${taskId}/runs`, { data: { provider: 'claude' }, timeout: 5000 });
  expect(response.status()).toBe(201);
  const { run } = (await response.json()) as { run: { id: string; runDirectory: string } };
  started = run;
  await page.goto(`/runs/${run.id}`);
  await expect(page.locator('.run-summary')).toContainText('Usage threshold70% (app setting)');
  await checkAxe(page);

  await page.goto('/settings');
  await page.getByRole('button', { name: `Use default: ${THRESHOLD.replace(' (%)', '')}` }).click();
  await expect(page.getByText('Back to the default. It applies from its next use, without a restart.')).toBeVisible();
  await expect(page.getByLabel(THRESHOLD)).toHaveValue('');
  await expect(form).toContainText('Now: Not set, default.');
  expect(fileApi()).not.toHaveProperty('quotaThresholdPercent');

  // A hand edit of the file shows on the next page load; an invalid file is reported and the last values stay.
  writeFileSync(server.configFile, JSON.stringify({ api: { ...fileApi(), pollIntervalMs: 750 } }));
  await page.reload();
  await expect(page.locator('form', { has: page.getByLabel('Run events polling interval (ms)') })).toContainText('Now: 750 ms, set in the file.');
  writeFileSync(server.configFile, '{ "api": { "pollIntervalMs": 5 } }');
  await page.reload();
  const problem = page.getByRole('alert').filter({ hasText: 'The configuration file is invalid.' });
  await expect(problem).toContainText('api.pollIntervalMs');
  await expect(page.locator('form', { has: page.getByLabel('Run events polling interval (ms)') })).toContainText('Now: 750 ms');
  // The alert stays above the tabs on every tab; the tab holding the named setting is marked on every tab.
  await page.getByRole('link', { name: 'Live view' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Live view' })).toBeFocused();
  await expect(problem).toBeVisible();
  await expect(page.getByRole('link', { name: marked('Runs', 1) })).toBeVisible();
  await checkAxe(page);
  writeFileSync(server.configFile, JSON.stringify({ api: { runTimeoutSeconds: 60 } }));
});

test('every tab loads with one h1, its name in the title and no serious axe violations; an unknown tab is the first', async ({ page }) => {
  for (const tab of TABS) {
    await page.goto(`/settings?tab=${tab.id}`);
    await expect(page).toHaveTitle(new RegExp(`^Settings: ${tab.label} `));
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 2, name: tab.label })).toBeVisible();
    await expect(page.getByRole('link', { name: tab.label, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[aria-current="page"]')).toHaveCount(1);
    await checkAxe(page);
  }
  await page.goto('/settings?tab=nothing');
  await expect(page.getByRole('heading', { level: 2, name: 'Runs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Runs', exact: true })).toHaveAttribute('aria-current', 'page');

  // Keyboard: the tab links are in the tab order; choosing one lands focus on the new panel's heading.
  await page.getByRole('link', { name: 'Run files' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/tab=files$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Run files' })).toBeFocused();
});

test('at 360 px the tab row scrolls on its own, the page does not scroll sideways, and axe passes', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const tab of ['local', 'server']) {
    await page.goto(`/settings?tab=${tab}`);
    const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
    expect(widths.page).toBeLessThanOrEqual(widths.view);
    const link = await page.getByRole('link', { name: 'Server and database' }).boundingBox();
    expect(link?.height ?? 0).toBeGreaterThanOrEqual(24);
    await checkAxe(page);
  }
  // The last tab can be reached by scrolling the row: the link scrolls into view when focused.
  await page.getByRole('link', { name: 'Server and database' }).focus();
  await expect(page.getByRole('link', { name: 'Server and database' })).toBeInViewport();
});

test('at 360 px the active tab is inside the visible part of the tab row on load, without moving the page or focus', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const tab of TABS) {
    await page.goto(`/settings?tab=${tab.id}`);
    const active = page.getByRole('link', { name: tab.label, exact: true });
    await expect(active).toHaveAttribute('aria-current', 'page');
    // Checked after the page settled: the row scrolls in an effect after the first paint.
    await expect.poll(async () => page.evaluate(() => {
      const row = document.querySelector('.settings-tabs ul')!.getBoundingClientRect();
      const link = document.querySelector('.settings-tabs a[aria-current="page"]')!.getBoundingClientRect();
      return link.left >= row.left - 0.5 && link.right <= row.right + 0.5;
    }), { message: `tab ${tab.id}` }).toBe(true);
    expect(await page.evaluate(() => ({ y: window.scrollY, focus: document.activeElement === document.body }))).toEqual({ y: 0, focus: true });
  }
});

test('saving, the default and a refused save keep the owner on the same tab and place', async ({ page }) => {
  const model = 'Local model name (as in ollama list)';
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/settings?tab=local');
  const form = page.locator('form', { has: page.getByLabel(model, { exact: true }) });
  await form.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 150));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await page.getByLabel(model, { exact: true }).fill('qwen-tabs-test');
  await page.getByRole('button', { name: `Save: ${model}` }).click();
  await expect(form).toContainText('Saved. It applies from its next use, without a restart.');
  await expect(form).toContainText('Now: qwen-tabs-test, set in the file.');
  await expect(page).toHaveURL(/\/settings\?tab=local$/);
  await expect(page.getByRole('link', { name: 'Local model', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(5);
  expect(fileApi()).toMatchObject({ helperModel: 'qwen-tabs-test' });

  await expect(page.getByRole('button', { name: `Save: ${model}` })).toBeEnabled();
  await page.getByRole('button', { name: `Use default: ${model}` }).click();
  await expect(form).toContainText('Back to the default.');
  await expect(page).toHaveURL(/\/settings\?tab=local$/);
  expect(fileApi()).not.toHaveProperty('helperModel');

  // The file breaks after the page loaded: the save is refused (409) on this tab, and the alert above the tabs says why.
  writeFileSync(server.configFile, '{ "api": { "helperTimeoutMs": 5 } }');
  await page.getByLabel(model, { exact: true }).fill('qwen-refused');
  await page.getByRole('button', { name: `Save: ${model}` }).click();
  await expect(form.getByRole('alert')).toContainText('Not saved.');
  await expect(form.getByRole('alert')).toContainText('first: api.helperTimeoutMs');
  await expect(page.getByRole('alert').filter({ hasText: 'The configuration file is invalid.' })).toContainText('api.helperTimeoutMs');
  await expect(page.getByRole('link', { name: marked('Local model', 1) })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/\/settings\?tab=local$/);
  await expect(page.getByLabel(model, { exact: true })).toHaveValue('qwen-refused');
  await checkAxe(page);
  writeFileSync(server.configFile, JSON.stringify({ api: { runTimeoutSeconds: 60 } }));
});

test('asks before a tab change drops unsaved text: Stay keeps it, Discard moves on; closing uses the browser prompt', async ({ page }) => {
  const interval = 'External run scan interval (ms)';
  await page.goto('/settings?tab=external');
  // Nothing typed: no prompt.
  await page.getByRole('link', { name: 'Live view' }).click();
  await expect(page).toHaveURL(/tab=live$/);
  await page.getByRole('link', { name: 'External runs' }).click();
  await expect(page).toHaveURL(/tab=external$/);

  await page.getByLabel(interval).fill('9000');
  await page.getByRole('link', { name: 'Run files' }).click();
  const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes in External run scan interval?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Stay' })).toBeFocused();
  await checkAxe(page);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/tab=external$/);
  await expect(page.getByLabel(interval)).toHaveValue('9000');
  await expect(page.getByRole('link', { name: 'Run files' })).toBeFocused();

  // Escape is Stay as well.
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/tab=external$/);

  // Reloading asks through the browser; accepting it reloads and drops the text.
  const prompt = page.waitForEvent('dialog');
  const reload = page.reload();
  const asked = await prompt;
  expect(asked.type()).toBe('beforeunload');
  await asked.accept();
  await reload;
  await expect(page.getByLabel(interval)).toHaveValue('5000');

  await page.getByLabel(interval).fill('9000');
  await page.getByRole('link', { name: 'Run files' }).click();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(/tab=files$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Run files' })).toBeFocused();
  expect(fileApi()).not.toHaveProperty('scanIntervalMs');
});

test('asks before browser Back or Forward drops unsaved text: Stay keeps the text and the history place, Discard moves', async ({ page }) => {
  const interval = 'External run scan interval (ms)';
  const dialog = page.getByRole('dialog', { name: 'Discard unsaved changes in External run scan interval?' });
  const place = () => page.evaluate(() => ({ url: location.search, index: window.navigation.currentEntry?.index, length: history.length }));
  await page.goto('/settings?tab=live');
  await page.getByRole('link', { name: 'External runs' }).click();
  await expect(page).toHaveURL(/tab=external$/);
  await page.getByRole('link', { name: 'Live view' }).click();
  await expect(page).toHaveURL(/tab=live$/);

  // Nothing typed: Back works as before, without a question.
  await page.goBack();
  await expect(page).toHaveURL(/tab=external$/);
  await expect(dialog).toBeHidden();

  await page.getByLabel(interval).fill('9000');
  const before = await place();
  expect(before).toMatchObject({ url: '?tab=external', index: 1 });

  // Back: the same question as for a tab link; Stay keeps the text, the history place and the focus in the field.
  await page.getByLabel(interval).focus();
  await page.evaluate(() => history.back());
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Stay' })).toBeFocused();
  await checkAxe(page);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  expect(await place()).toEqual(before);
  await expect(page.getByLabel(interval)).toHaveValue('9000');
  await expect(page.getByLabel(interval)).toBeFocused();

  // Forward asks too; Escape is Stay.
  await page.evaluate(() => history.forward());
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await place()).toEqual(before);
  await expect(page.getByLabel(interval)).toHaveValue('9000');

  // Discard completes the move Back asked for, and nothing was saved.
  await page.evaluate(() => history.back());
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(/tab=live$/);
  expect(await place()).toMatchObject({ url: '?tab=live', index: 0, length: before.length });
  await expect(page.getByRole('heading', { level: 2, name: 'Live view' })).toBeFocused();
  expect(fileApi()).not.toHaveProperty('scanIntervalMs');
});
