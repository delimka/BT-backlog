import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createRun, finishRun } from '../../src/runs/runs.repository';
import { startTestApi, type TestApi } from '../support/test-api';

let api: TestApi;
let repository: string;
let projectId: string;
beforeAll(async () => {
  repository = mkdtempSync(join(tmpdir(), 'backlog stream '));
  mkdirSync(join(repository, 'docs'));
  writeFileSync(join(repository, 'docs/HANDOFF.md'), '# Handoff\n');
  api = await startTestApi(__dirname, {
    runtimeEntry: join(__dirname, '../fixtures/fake-runtime.mjs'), env: { BT_RUN_TIMEOUT_SECONDS: '60' },
  });
  const project = await api.request('POST', '/projects', { name: 'Streams', repositoryPath: repository });
  projectId = (project.body as { id: string }).id;
}, 30_000);
afterAll(async () => {
  await api?.close();
  delete process.env.FAKE_RUNTIME_SCENARIO;
  if (repository) rmSync(repository, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

async function task() {
  return (await api.request('POST', '/tasks', { projectId, title: 'Watch run', role: 'developer' })).body as { id: string };
}

it('replays all stored pages, resumes strictly after the last event id and closes with the stored result', async () => {
  const run = await createRun(api.testDb.db, { taskId: (await task()).id, startProvider: 'claude', permissionProfile: 'test' });
  // Cross the 500-event page boundary with independently checked sequence numbers.
  await api.testDb.db.insertInto('runEvents').values(Array.from({ length: 505 }, (_, index) => ({
    runId: run.id, sequence: index + 1, schemaVersion: 'bt-run-events/1', type: 'progress',
    payload: JSON.stringify({ text: `Step ${index + 1}`, exit_code: 0, permissions: { write_dirs: ['repo'] } }), eventTime: new Date(),
  }))).execute();
  await finishRun(api.testDb.db, run.id, { status: 'succeeded', finalMessage: 'Ready', commits: ['abc123 Add view'] });
  const url = `${api.baseUrl}/runs/${run.id}/events/stream`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const text = await response.text();
  expect([...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]))).toEqual(
    Array.from({ length: 505 }, (_, index) => index + 1),
  );
  expect(text).toContain('event: run-state');
  expect(text).toContain('"finalMessage":"Ready"');
  const firstFrame = JSON.parse(text.split('\n').find((line) => line.startsWith('data: '))!.slice(6)) as { payload: unknown };
  expect(firstFrame.payload).toMatchObject({ exit_code: 0, permissions: { write_dirs: ['repo'] } });
  const stored = await api.request('GET', `/runs/${run.id}/events`);
  expect((stored.body as { payload: unknown }[])[0]?.payload).toMatchObject({ exit_code: 0, permissions: { write_dirs: ['repo'] } });
  const resumed = await fetch(`${url}?after=1`, { headers: { 'Last-Event-ID': '503' }, signal: AbortSignal.timeout(5000) });
  expect([...(await resumed.text()).matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]))).toEqual([504, 505]);
  const queried = await fetch(`${url}?after=504`, { signal: AbortSignal.timeout(5000) });
  expect([...(await queried.text()).matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]))).toEqual([505]);
});

it('follows new fake-runtime events, and disconnecting a reader leaves the run alive', async () => {
  process.env.FAKE_RUNTIME_SCENARIO = 'slow';
  const { run } = (await api.request('POST', `/tasks/${(await task()).id}/runs`, { provider: 'claude' })).body as { run: { id: string } };
  const abort = new AbortController();
  const stream = await fetch(`${api.baseUrl}/runs/${run.id}/events/stream`, {
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
  });
  expect(stream.status).toBe(200);
  const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
  let text = '';
  while (!text.includes('attempt.started')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('Stream ended before the new event');
    text += new TextDecoder().decode(chunk.value);
  }
  abort.abort();
  await reader.cancel().catch(() => undefined);
  expect((await api.request('GET', `/runs/${run.id}`)).body).toMatchObject({ status: 'running' });
  await expect.poll(async () => (await api.request('GET', `/runs/${run.id}`)).body, { timeout: 10_000 }).toMatchObject({ status: 'succeeded' });
});

it('validates cursors and run ids before starting a stream', async () => {
  const run = await createRun(api.testDb.db, { taskId: (await task()).id, startProvider: 'codex', permissionProfile: 'test' });
  for (const cursor of ['-1', '1.5', 'x', '1000000000']) {
    const response = await fetch(`${api.baseUrl}/runs/${run.id}/events/stream?after=${cursor}`, { signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(400);
  }
  expect((await api.request('GET', '/runs/999999/events/stream')).status).toBe(404);
});
