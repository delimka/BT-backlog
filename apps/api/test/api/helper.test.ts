import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HANDOFF_DRAFT, startFakeOllama, SUMMARY_TEXT, type FakeOllama } from '../fixtures/fake-ollama.mjs';
import { startTestApi, type TestApi } from '../support/test-api';

// The local model helper API (task 013) against a fake Ollama server: one request at a time, progress, cancel,
// the summary stored with the run, the handoff draft only returned, and the owner's handoff save. Needs the Docker
// database.
interface Job {
  id: number;
  kind: string;
  targetId: string;
  state: 'running' | 'done' | 'failed';
  outputTokens: number;
  error: { code: string; message: string } | null;
  draft: Record<string, string> | null;
}

interface Status {
  enabled: boolean;
  model: string;
  job: Job | null;
}

let api: TestApi;
let ollama: FakeOllama;
let taskId: string;
let runId: string;

const status = async () => (await api.request('GET', '/helper')).body as Status;
const useModel = (model: string) => api.request('PATCH', '/settings', { values: { helperModel: model } });

async function finished(jobId: number): Promise<Job> {
  await expect.poll(async () => (await status()).job?.state, { timeout: 10_000 }).not.toBe('running');
  const job = (await status()).job!;
  expect(job.id).toBe(jobId);
  return job;
}

beforeAll(async () => {
  ollama = await startFakeOllama();
  api = await startTestApi(__dirname, { settings: { helperUrl: ollama.url } });
  const project = await api.request('POST', '/projects', { name: 'Helper', repositoryPath: 'C:/dev/helper' });
  const task = await api.request('POST', '/tasks', { projectId: (project.body as { id: string }).id, title: 'Settings page', role: 'developer' });
  taskId = (task.body as { id: string }).id;
  const run = await api.testDb.db.insertInto('runs').values({
    taskId, startProvider: 'claude', provider: 'codex', permissionProfile: 'default', status: 'succeeded',
    finishedAt: sql<Date>`now()`, finalMessage: 'Implemented the settings page.', commits: ['abc1234'],
  }).returning('id').executeTakeFirstOrThrow();
  runId = run.id;
  await api.testDb.db.insertInto('runEvents').values({
    runId, sequence: 1, schemaVersion: 'bt-run-events/1', type: 'run.finished', payload: JSON.stringify({ status: 'succeeded' }), eventTime: new Date(),
  }).execute();
});

afterAll(async () => {
  await api?.close();
  await ollama?.close();
});

describe('local model helper', () => {
  it('is off by default and refuses requests until it is turned on', async () => {
    expect(await status()).toEqual({ enabled: false, model: 'qwen2.5-coder:7b', job: null });
    const refused = await api.request('POST', `/runs/${runId}/summary`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'disabled' });
    expect((await api.request('PATCH', '/settings', { values: { helperEnabled: 'true' } })).status).toBe(200);
    expect((await status()).enabled).toBe(true);
  });

  it('summarizes a finished run from its stored data and stores the summary with the run', async () => {
    const started = await api.request('POST', `/runs/${runId}/summary`);
    expect(started.status).toBe(202);
    const job = await finished((started.body as Job).id);
    expect(job).toMatchObject({ kind: 'summary', targetId: runId, state: 'done', error: null });
    expect(job.outputTokens).toBeGreaterThan(0);
    const sent = ollama.requests.at(-1) as { messages: { role: string; content: string }[] };
    expect(sent.messages[1]!.content).toContain('Implemented the settings page.');
    expect(sent.messages[1]!.content).toContain('run.finished');
    const run = (await api.request('GET', `/runs/${runId}`)).body as { summary: string; summaryModel: string; summaryAt: string };
    expect(run).toMatchObject({ summary: SUMMARY_TEXT, summaryModel: 'qwen2.5-coder:7b' });
    expect(Date.parse(run.summaryAt)).not.toBeNaN();
  });

  it('runs one request at a time, keeps serving other requests, and cancels the running one', async () => {
    await useModel('hold');
    const started = await api.request('POST', `/runs/${runId}/summary`);
    expect(started.status).toBe(202);
    await expect.poll(() => ollama.holding()).toBe(true);
    expect((await status()).job).toMatchObject({ state: 'running', outputTokens: 1 });
    // A slow model does not block the rest of the API.
    expect((await api.request('GET', '/projects')).status).toBe(200);
    const busy = await api.request('POST', `/tasks/${taskId}/handoff-draft`);
    expect(busy.status).toBe(409);
    expect(busy.body).toMatchObject({ code: 'busy' });
    // Cancelling another request id does nothing.
    expect((await api.request('POST', '/helper/cancel', { jobId: (started.body as Job).id + 100 })).status).toBe(200);
    expect((await status()).job?.state).toBe('running');
    await api.request('POST', '/helper/cancel', { jobId: (started.body as Job).id });
    const job = await finished((started.body as Job).id);
    expect(job.error?.code).toBe('cancelled');
    await expect.poll(() => ollama.holding()).toBe(false);
    // The stored summary is kept when a new one fails.
    expect(((await api.request('GET', `/runs/${runId}`)).body as { summary: string }).summary).toBe(SUMMARY_TEXT);
  });

  it('tells a missing model and a malformed answer apart, and the API keeps working', async () => {
    await useModel('missing');
    let job = await finished(((await api.request('POST', `/runs/${runId}/summary`)).body as Job).id);
    expect(job.error?.code).toBe('model_missing');
    await useModel('wrong');
    job = await finished(((await api.request('POST', `/tasks/${taskId}/handoff-draft`)).body as Job).id);
    expect(job.error?.code).toBe('malformed');
    expect((await api.request('GET', `/tasks/${taskId}`)).status).toBe(200);
  });

  it('drafts a handoff without saving it; the owner saves it through the handoff endpoint', async () => {
    await useModel('qwen2.5-coder:7b');
    const started = await api.request('POST', `/tasks/${taskId}/handoff-draft`);
    expect(started.status).toBe(202);
    const job = await finished((started.body as Job).id);
    expect(job).toMatchObject({ kind: 'handoff', targetId: taskId, state: 'done', draft: HANDOFF_DRAFT });
    expect(ollama.requests.at(-1)).toHaveProperty('format');
    expect(((await api.request('GET', `/tasks/${taskId}/handoff`)).body as { handoff: unknown }).handoff).toBeNull();

    const saved = await api.request('PUT', `/tasks/${taskId}/handoff`, { ...HANDOFF_DRAFT, nextSteps: 'Edited by the owner.' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ done: 'Settings page added.', nextSteps: 'Edited by the owner.', updatedBy: 'owner' });
    await api.request('PUT', `/tasks/${taskId}/handoff`, { done: 'Second version' });
    const stored = (await api.request('GET', `/tasks/${taskId}/handoff`)).body as { handoff: { done: string; nextSteps: string }; previous: { nextSteps: string } };
    expect(stored.handoff).toMatchObject({ done: 'Second version', nextSteps: '' });
    expect(stored.previous.nextSteps).toBe('Edited by the owner.');
  });

  it('refuses an empty handoff, unknown fields and requests for missing or running items', async () => {
    expect((await api.request('PUT', `/tasks/${taskId}/handoff`, { done: ' ' })).body).toMatchObject({ field: 'done' });
    expect((await api.request('PUT', `/tasks/${taskId}/handoff`, { other: 'x' })).body).toMatchObject({ field: 'other' });
    expect((await api.request('PUT', '/tasks/999999/handoff', { done: 'x' })).status).toBe(404);
    expect((await api.request('POST', '/runs/999999/summary')).status).toBe(404);
    const running = await api.testDb.db.insertInto('runs').values({ taskId, startProvider: 'claude', provider: 'claude', permissionProfile: 'default' })
      .returning('id').executeTakeFirstOrThrow();
    expect((await api.request('POST', `/runs/${running.id}/summary`)).body).toMatchObject({ code: 'not_finished' });
    const other = await api.request('POST', '/tasks', { projectId: (await api.testDb.db.selectFrom('projects').select('id').executeTakeFirstOrThrow()).id, title: 'No runs', role: 'developer' });
    expect((await api.request('POST', `/tasks/${(other.body as { id: string }).id}/handoff-draft`)).body).toMatchObject({ code: 'no_run' });
    expect((await api.request('POST', '/helper/cancel', { jobId: 'x' })).body).toMatchObject({ field: 'jobId' });
  });

  it('refuses an Ollama address on another computer unless the owner allows it', async () => {
    const remote = await api.request('PATCH', '/settings', { values: { helperUrl: 'http://192.168.1.20:11434' } });
    expect(remote.status).toBe(400);
    expect(remote.body).toMatchObject({ field: 'helperUrl' });
    expect((await api.request('PATCH', '/settings', { values: { helperUrl: 'ftp://127.0.0.1' } })).body).toMatchObject({ field: 'helperUrl' });
    expect((await api.request('PATCH', '/settings', { values: { helperEnabled: 'yes' } })).body).toMatchObject({ field: 'helperEnabled' });
    expect((await api.request('PATCH', '/settings', { values: { helperAllowRemote: true, helperUrl: 'http://192.168.1.20:11434/' } })).status).toBe(200);
    const listed = ((await api.request('GET', '/settings')).body as { settings: { key: string; value: unknown }[] }).settings;
    expect(listed.find((item) => item.key === 'helperUrl')?.value).toBe('http://192.168.1.20:11434');
    // Taking the permission back while the address is remote is refused on the permission.
    const back = await api.request('PATCH', '/settings', { values: { helperAllowRemote: false } });
    expect(back.body).toMatchObject({ field: 'helperAllowRemote' });
    // A hand edit that breaks the rule leaves the last valid values in effect and shows the problem.
    api.configFile.write({ api: { helperEnabled: true, helperUrl: 'http://192.168.1.20:11434' } });
    const file = ((await api.request('GET', '/settings')).body as { file: { error: string | null } }).file;
    expect(file.error).toContain('api.helperUrl: Ollama address must be on this computer');
  });
});
