import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import axe from 'axe-core';

// The settings page (task 012): every setting listed with its value, default and source; a run-time value saved
// into the configuration file with who and when, used by the next run without a restart, and set back to its default;
// a hand edit of the file shown without a restart.
const requireApi = createRequire(__filename);
const fixtures = dirname(requireApi.resolve('../../../api/test/fixtures/browser-api.mjs'));
const { startBrowserApi } = requireApi('../../../api/test/fixtures/browser-api.mjs') as {
  startBrowserApi: (port: number, fixtureDirectory: string) => Promise<{ repository: string; configFile: string; close(): Promise<void> }>;
};
declare global { interface Window { axe: typeof axe } }
const API = 'http://127.0.0.1:3101';
const THRESHOLD = 'Usage threshold for switching provider (%)';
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
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByText(`Every setting is kept in ${server.configFile}`)).toBeVisible();
  const atStart = page.getByRole('region', { name: 'Set at start' });
  await expect(atStart.getByRole('row', { name: /Database password/ })).toContainText('Set (hidden)');
  await expect(atStart.getByRole('row', { name: /Database password/ })).toContainText('POSTGRES_PASSWORD');
  await expect(atStart.getByRole('row', { name: /Database connections/ })).toContainText('api.databasePoolSize');
  await expect(page.getByRole('region', { name: 'Web app' }).getByRole('row', { name: /Time an API call may take/ })).toContainText('5000 ms');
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
  await checkAxe(page);

  await field.fill('70');
  await page.getByRole('button', { name: `Save: ${THRESHOLD.replace(' (%)', '')}` }).click();
  await expect(page.getByText('Saved. It applies from its next use, without a restart.')).toBeVisible();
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
  await expect(page.getByRole('alert')).toContainText('The configuration file is invalid.');
  await expect(page.getByRole('alert')).toContainText('api.pollIntervalMs');
  await expect(page.locator('form', { has: page.getByLabel('Run events polling interval (ms)') })).toContainText('Now: 750 ms');
  await checkAxe(page);
  writeFileSync(server.configFile, JSON.stringify({ api: { runTimeoutSeconds: 60 } }));
});
