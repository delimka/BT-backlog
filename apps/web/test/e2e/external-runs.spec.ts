import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import axe from 'axe-core';

// A run started outside the app (task 011): the fake runtime is started as the command line would start the
// real one, next to the browser-test API, which finds its folder.
const requireApi = createRequire(__filename);
const fixtures = dirname(requireApi.resolve('../../../api/test/fixtures/browser-api.mjs'));
const { startBrowserApi } = requireApi('../../../api/test/fixtures/browser-api.mjs') as {
  startBrowserApi: (port: number, fixtureDirectory: string) => Promise<{
    repository: string;
    configFile: string;
    query(text: string, values?: unknown[]): Promise<unknown[]>;
    close(): Promise<void>;
  }>;
};
declare global { interface Window { axe: typeof axe } }
const API = 'http://127.0.0.1:3101';
const TASK_FILE = 'products/alpha/tasks/011-example.md';
const RUN_ID = 'cli-browser';
let server: Awaited<ReturnType<typeof startBrowserApi>>;
let projectId: string;
let taskId: string;
let child: ChildProcess | undefined;

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run()).violations);
  expect(violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([]);
}

test.beforeAll(async ({ request }) => {
  server = await startBrowserApi(3101, fixtures);
  mkdirSync(join(server.repository, 'docs', '.agent-runs'), { recursive: true });
  mkdirSync(join(server.repository, 'products', 'alpha', 'tasks'), { recursive: true });
  writeFileSync(join(server.repository, TASK_FILE), '---\nid: 011\nstatus: todo\n---\n\n# Example\n');
  writeFileSync(server.configFile, JSON.stringify({ api: { runTimeoutSeconds: 60, scanIntervalMs: 300 } }));
  const project = await request.post(`${API}/projects`, { data: { name: 'Outside runs', repositoryPath: server.repository }, timeout: 5000 });
  projectId = ((await project.json()) as { id: string }).id;
  const task = await request.post(`${API}/tasks`, { data: { projectId, title: 'Started from the command line', role: 'developer' }, timeout: 5000 });
  taskId = ((await task.json()) as { id: string }).id;
  // What the import stores for products/alpha/tasks/011-example.md.
  await server.query('UPDATE tasks SET source_file = $1 WHERE id = $2', ['alpha/tasks/011-example.md', taskId]);
});

test.afterAll(async () => {
  if (child !== undefined && child.exitCode === null) {
    writeFileSync(join(server.repository, 'docs', '.agent-runs', RUN_ID, 'continue'), 'go');
    await new Promise((resolve) => child!.once('exit', resolve));
  }
  await server?.close();
});

test('smoke: an external run refuses a start with a visible error, is listed in its project and streams on its page', async ({ page, request }) => {
  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByRole('button', { name: 'Start run' })).toBeVisible();
  // Started after the page loaded: the page still offers a start, and the API refuses it.
  child = spawn(process.execPath, [join(fixtures, 'fake-runtime.mjs'), '--workspace', server.repository, '--task', TASK_FILE,
    '--start', 'codex', '--run-id', RUN_ID], { env: { ...process.env, FAKE_RUNTIME_SCENARIO: 'interactive' }, stdio: 'ignore' });
  await expect.poll(async () => {
    const runs = (await (await request.get(`${API}/projects/${projectId}/runs`)).json()) as { externalRunId: string | null }[];
    return runs.some((run) => run.externalRunId === RUN_ID);
  }, { timeout: 15_000 }).toBe(true);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByText(/started outside the app that is still working/)).toBeVisible();
  await checkAxe(page);

  await page.goto(`/projects/${projectId}`);
  const runs = page.getByRole('region', { name: 'Runs' });
  await expect(runs.getByText(RUN_ID)).toBeVisible();
  await expect(runs.getByText(/started outside the app/)).toBeVisible();
  await checkAxe(page);

  await runs.getByRole('link', { name: /^Run \d+$/ }).click();
  await expect(page.getByText(/Started outside the app, from run folder/)).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.getByText('Codex, Claude')).toBeVisible();
  await checkAxe(page);
  writeFileSync(join(server.repository, 'docs', '.agent-runs', RUN_ID, 'continue'), 'go');
  await expect(page.getByRole('list', { name: 'Run events' }).getByText('Codex: shell: pnpm lint', { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('list', { name: 'Run events' })
    .getByText(/Provider switch: Codex stopped.*usage limit reached.*Claude continues/)).toBeVisible();
  await expect(page.getByText('Succeeded', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('abc123 Add the change', { exact: true })).toBeVisible();
  await checkAxe(page);
  await page.getByRole('link', { name: 'Back to task' }).click();
  await expect(page.getByRole('region', { name: 'Runs' }).getByText(RUN_ID)).toBeVisible();
});
