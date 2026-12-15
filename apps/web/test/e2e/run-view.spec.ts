import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import axe from 'axe-core';

const requireApi = createRequire(__filename);
const { startBrowserApi } = requireApi('../../../api/test/fixtures/browser-api.mjs') as {
  startBrowserApi: (port: number, fixtureDirectory: string) => Promise<{ repository: string; close(): Promise<void> }>;
};
declare global { interface Window { axe: typeof axe } }
const API = 'http://127.0.0.1:3101';
interface TestRun { id: string; taskId: string; eventsFile: string; status: string }
let server: Awaited<ReturnType<typeof startBrowserApi>>;
let projectId: string;
const runs: TestRun[] = [];

test.beforeAll(async ({ request }) => {
  server = await startBrowserApi(3101, dirname(requireApi.resolve('../../../api/test/fixtures/browser-api.mjs')));
  const response = await request.post(`${API}/projects`, { data: { name: 'Browser runs', repositoryPath: server.repository }, timeout: 5000 });
  expect(response.ok()).toBe(true);
  projectId = ((await response.json()) as { id: string }).id;
});
test.afterAll(async ({ request }) => {
  for (const run of runs) {
    writeFileSync(join(dirname(run.eventsFile), 'continue'), 'go');
    await expect.poll(async () => ((await (await request.get(`${API}/runs/${run.id}`)).json()) as TestRun).status, { timeout: 10_000 }).not.toBe('running');
  }
  await server?.close();
});

async function newRun(request: APIRequestContext): Promise<TestRun> {
  const task = await request.post(`${API}/tasks`, { data: { projectId, title: 'Watch a fake run', role: 'developer' }, timeout: 5000 });
  const taskId = ((await task.json()) as { id: string }).id;
  const response = await request.post(`${API}/tasks/${taskId}/runs`, { data: { provider: 'claude' }, timeout: 5000 });
  expect(response.status()).toBe(201);
  const { run } = (await response.json()) as { run: TestRun };
  runs.push(run);
  return run;
}

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run()).violations);
  expect(violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([]);
}

test('smoke: shows a JSONL event within two seconds, switches providers and reloads a finished run without SSE', async ({ page, request }) => {
  const run = await newRun(request);
  let refused = false;
  await page.route(`**/runs/${run.id}/events/stream*`, async (route) => {
    if (!refused) {
      refused = true;
      await route.fulfill({ status: 503, body: 'API restarting' });
    } else await route.continue();
  });
  const opened = page.waitForResponse((response) => response.url().includes(`/runs/${run.id}/events/stream`) && response.status() === 200);
  await page.goto(`/runs/${run.id}`);
  await opened;
  expect(refused).toBe(true);
  await expect(page.getByRole('status')).toContainText('Claude');
  await checkAxe(page);
  // Release the fake writer only after the actual browser subscription and accessibility check are ready.
  const released = Date.now();
  writeFileSync(join(dirname(run.eventsFile), 'continue'), 'go');
  const step = page.getByRole('list', { name: 'Run events' }).getByText('Claude: shell: pnpm lint', { exact: true });
  await expect(step).toBeVisible({ timeout: 2000 });
  const visible = Date.now();
  expect(visible - released).toBeLessThan(2000);
  console.log(`JSONL-to-page upper bound: ${visible - released} ms (includes writer release delay)`);
  // While the run is live the status line repeats the switch; check the event itself.
  await expect(page.getByRole('list', { name: 'Run events' })
    .getByText(/Provider switch: Claude stopped.*usage limit reached.*Codex continues/)).toBeVisible();
  await expect(page.getByText('Succeeded', { exact: true })).toBeVisible();
  await expect(page.getByText('Implemented the change.', { exact: true })).toBeVisible();
  await expect(page.getByText('abc123 Add the change', { exact: true })).toBeVisible();
  await expect(page.getByText('Run finished: review (exit 0)', { exact: true })).toBeVisible();
  const eventCount = await page.getByRole('list', { name: 'Run events' }).getByRole('listitem').count();
  let subscriptions = 0;
  page.on('request', (req) => { if (req.url().includes('/events/stream')) subscriptions += 1; });
  await page.reload();
  await expect(page.getByText('Succeeded', { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Run events' }).getByRole('listitem')).toHaveCount(eventCount);
  expect(subscriptions).toBe(0);
  await checkAxe(page);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`run-${colorScheme}-${width}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 320, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await checkAxe(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  }
  await page.getByRole('link', { name: 'Back to task' }).focus();
  await expect(page.getByRole('link', { name: 'Back to task' })).toBeFocused();
});

test('smoke: shows the stored runtime failure reason', async ({ page, request }) => {
  const run = await newRun(request);
  await page.goto(`/runs/${run.id}`);
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  writeFileSync(join(dirname(run.eventsFile), 'fail'), 'yes');
  writeFileSync(join(dirname(run.eventsFile), 'continue'), 'go');
  await expect(page.getByText('Failed', { exact: true })).toBeVisible();
  await expect(page.getByText('claude subscription login could not be verified', { exact: true })).toBeVisible();
  await checkAxe(page);
});

test('smoke: closing the browser tab leaves the fake runtime running to completion', async ({ page, request }) => {
  const run = await newRun(request);
  const opened = page.waitForResponse((response) => response.url().includes(`/runs/${run.id}/events/stream`) && response.status() === 200);
  await page.goto(`/runs/${run.id}`);
  await opened;
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await page.close();
  expect((await (await request.get(`${API}/runs/${run.id}`)).json()) as TestRun).toMatchObject({ status: 'running' });
  writeFileSync(join(dirname(run.eventsFile), 'continue'), 'go');
  await expect.poll(async () => ((await (await request.get(`${API}/runs/${run.id}`)).json()) as TestRun).status, { timeout: 10_000 }).toBe('succeeded');
});
