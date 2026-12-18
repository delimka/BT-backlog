import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import axe from 'axe-core';
import type * as FakeOllamaFixture from '../../../api/test/fixtures/fake-ollama.mjs';

// The local model helper in the browser (task 013), against a fake Ollama server: a run summary stored and shown, a
// request cancelled mid-way, and a handoff draft edited and saved through the handoff form. axe on each page.
const requireApi = createRequire(__filename);
const fixtures = dirname(requireApi.resolve('../../../api/test/fixtures/browser-api.mjs'));
const { startBrowserApi } = requireApi('../../../api/test/fixtures/browser-api.mjs') as {
  startBrowserApi: (port: number, fixtureDirectory: string) => Promise<{
    repository: string;
    configFile: string;
    query(text: string, values?: unknown[]): Promise<Record<string, unknown>[]>;
    close(): Promise<void>;
  }>;
};
const { startFakeOllama, SUMMARY_TEXT } = requireApi('../../../api/test/fixtures/fake-ollama.mjs') as typeof FakeOllamaFixture;
declare global { interface Window { axe: typeof axe } }
const API = 'http://127.0.0.1:3101';
let server: Awaited<ReturnType<typeof startBrowserApi>>;
let ollama: Awaited<ReturnType<typeof startFakeOllama>>;
let taskId: string;
let runId: string;

async function checkAxe(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run()).violations);
  expect(violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([]);
}

/** Sets the model in the API's configuration file; the API reads the file again at the next request. */
function useModel(model: string) {
  writeFileSync(server.configFile, JSON.stringify({ api: { runTimeoutSeconds: 60, helperEnabled: true, helperUrl: ollama.url, helperModel: model } }));
}

test.beforeAll(async ({ request }) => {
  ollama = await startFakeOllama();
  server = await startBrowserApi(3101, fixtures);
  useModel('qwen2.5-coder:7b');
  const project = await request.post(`${API}/projects`, { data: { name: 'Helper', repositoryPath: server.repository }, timeout: 5000 });
  const projectId = ((await project.json()) as { id: string }).id;
  const task = await request.post(`${API}/tasks`, { data: { projectId, title: 'Add the settings page', role: 'developer' }, timeout: 5000 });
  taskId = ((await task.json()) as { id: string }).id;
  const [run] = await server.query(
    `INSERT INTO runs (task_id, start_provider, provider, permission_profile, status, finished_at, final_message, commits)
     VALUES ($1, 'claude', 'codex', 'default', 'succeeded', now(), 'Implemented the settings page.', ARRAY['abc1234']) RETURNING id`,
    [taskId],
  );
  runId = String(run!['id']);
});

test.afterAll(async () => {
  await server?.close();
  await ollama?.close();
});

test('summarizes a finished run, stores the summary, and cancels a slow request', async ({ page }) => {
  await page.goto(`/runs/${runId}`);
  const section = page.getByRole('region', { name: 'Summary by the local model' });
  await expect(section).toContainText('No summary yet.');
  await checkAxe(page);
  await section.getByRole('button', { name: 'Summarize with the local model' }).click();
  await expect(section.getByText(SUMMARY_TEXT)).toBeVisible({ timeout: 10_000 });
  await expect(section).toContainText('A draft written by qwen2.5-coder:7b');
  await checkAxe(page);

  useModel('hold');
  await section.getByRole('button', { name: 'Summarize again' }).click();
  await expect(section.getByText(/hold is writing: 1 of at most 512 tokens/)).toBeVisible({ timeout: 10_000 });
  await expect(section.getByRole('progressbar')).toBeVisible();
  await checkAxe(page);
  // Other pages keep working while the model writes.
  expect((await page.request.get(`/tasks/${taskId}`)).ok()).toBe(true);
  await section.getByRole('button', { name: 'Cancel' }).click();
  await expect(section.getByRole('alert')).toContainText('Cancelled. Nothing was changed.', { timeout: 10_000 });
  await expect.poll(() => ollama.holding()).toBe(false);
  await expect(section.getByText(SUMMARY_TEXT)).toBeVisible();
});

test('drafts a handoff that is saved only from the handoff form', async ({ page }) => {
  useModel('qwen2.5-coder:7b');
  await page.goto(`/tasks/${taskId}`);
  const handoff = page.getByRole('region', { name: 'Handoff' });
  await expect(handoff).toContainText('No handoff yet.');
  await handoff.getByRole('button', { name: 'Draft the handoff' }).click();
  const form = page.getByRole('form', { name: 'Handoff draft' });
  await expect(form).toContainText(`Written by the local model qwen2.5-coder:7b from run ${runId}`, { timeout: 10_000 });
  await expect(form.getByLabel('Done')).toHaveValue('Settings page added.');
  await checkAxe(page);
  // Not saved until the owner saves the form.
  expect(((await (await page.request.get(`${API}/tasks/${taskId}/handoff`)).json()) as { handoff: unknown }).handoff).toBeNull();
  await form.getByLabel('Next steps').fill('Owner reviews the settings page.');
  await form.getByRole('button', { name: 'Save handoff' }).click();
  await expect(handoff.locator('dl.handoff').first()).toContainText('Owner reviews the settings page.');
  await expect(handoff).toContainText('by owner');
  await expect(page.getByRole('form', { name: 'Handoff draft' })).toHaveCount(0);
  await checkAxe(page);
});

test('shows the helper settings with the switch on the settings page', async ({ page }) => {
  await page.goto('/settings?tab=local');
  const group = page.getByRole('region', { name: 'Local model' });
  await expect(group.getByLabel('Local model helper for run summaries and handoff drafts', { exact: true })).toHaveValue('true');
  await expect(group.getByLabel('Ollama address', { exact: true })).toHaveValue(ollama.url);
  await checkAxe(page);
});
