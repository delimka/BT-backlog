import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveHandoff } from '../../src/handoffs/handoffs.repository';
import { parseTaskFile } from '../../src/import/task-file';
import { readRunTaskFile } from '../../src/runs/run-task-file';
import { startTestApi, type TestApi } from '../support/test-api';

// Run endpoints and the worker (task 006) with a fake runtime (test/fixtures/fake-runtime.mjs): no provider is
// called. Needs the Docker database.
const FAKE_RUNTIME = join(__dirname, '..', 'fixtures', 'fake-runtime.mjs');

interface RunBody {
  id: string;
  taskId: string;
  startProvider: string;
  provider: string;
  status: string;
  pid: number | null;
  finalMessage: string | null;
  commits: string[];
  exitCode: number | null;
  failureReason: string | null;
  eventsFile: string;
  runDirectory: string;
  taskFile: string;
  warnings: string[];
}

interface EventBody {
  sequence: number;
  type: string;
  schemaVersion: string;
  readable: boolean;
  payload: Record<string, unknown>;
}

let api: TestApi;
let repository: string;
let projectId: string;

async function createTask(title: string, status = 'todo'): Promise<string> {
  const response = await api.request('POST', '/tasks', { projectId, title, role: 'developer', status });
  expect(response.status).toBe(201);
  return (response.body as { id: string }).id;
}

async function startRun(taskId: string, scenario: string, provider = 'claude') {
  process.env.FAKE_RUNTIME_SCENARIO = scenario;
  return api.request('POST', `/tasks/${taskId}/runs`, { provider });
}

async function finished(runId: string): Promise<RunBody> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const run = (await api.request('GET', `/runs/${runId}`)).body as RunBody;
    if (run.status !== 'running') return run;
    if (Date.now() > deadline) throw new Error(`Run ${runId} still running`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function events(runId: string): Promise<EventBody[]> {
  return (await api.request('GET', `/runs/${runId}/events`)).body as EventBody[];
}

async function taskStatus(taskId: string): Promise<string> {
  return ((await api.request('GET', `/tasks/${taskId}`)).body as { status: string }).status;
}

beforeAll(async () => {
  repository = mkdtempSync(join(tmpdir(), 'backlog runs '));
  mkdirSync(join(repository, 'docs'));
  writeFileSync(join(repository, 'docs', 'HANDOFF.md'), '# Handoff\n');
  api = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, env: { BT_RUN_TIMEOUT_SECONDS: '60' } });
  const response = await api.request('POST', '/projects', { name: 'Runs', repositoryPath: repository });
  projectId = (response.body as { id: string }).id;
}, 30_000);

afterAll(async () => {
  await api?.close();
  delete process.env.FAKE_RUNTIME_SCENARIO;
  rmSync(repository, { recursive: true, force: true });
});

describe('POST /tasks/:id/runs', () => {
  it('starts the runtime, stores every event in order, follows the switch and finishes with its result', async () => {
    const taskId = await createTask('Switching run');
    const response = await startRun(taskId, 'switch');
    expect(response.status).toBe(201);
    const { run, task } = response.body as { run: RunBody; task: { status: string } };
    expect(run).toMatchObject({ taskId, startProvider: 'claude', provider: 'claude', status: 'running' });
    expect(run.pid).toEqual(expect.any(Number));
    expect(task.status).toBe('in_progress');

    const done = await finished(run.id);
    expect(done).toMatchObject({
      status: 'succeeded',
      provider: 'codex',
      finalMessage: 'Implemented the change.',
      commits: ['abc123 Add the change'],
      exitCode: 0,
      failureReason: null,
    });
    expect(await taskStatus(taskId)).toBe('review');

    const stored = await events(run.id);
    const lines = readFileSync(done.eventsFile, 'utf8').split('\n').filter(Boolean);
    expect(stored).toHaveLength(lines.length);
    expect(stored.map((event) => event.sequence)).toEqual(lines.map((_, index) => index + 1));
    expect(stored.every((event) => event.readable && event.schemaVersion === 'bt-run-events/1')).toBe(true);
    expect(stored.map((event) => event.type)).toContain('provider.switched');
    expect(stored.at(-1)?.type).toBe('run.finished');
    expect((await api.request('GET', `/runs/${run.id}/events?after=3`)).body).toEqual(stored.slice(3));

    const taskFile = readFileSync(done.taskFile, 'utf8');
    expect(taskFile).toMatch(new RegExp(`^---\nid: ${taskId}\nstatus: review\nprovider: claude\nrole: developer\npriority: medium\n---\n\n# Switching run\n`));
    expect(done.taskFile.replaceAll('\\', '/')).toMatch(/\/docs\/\.agent-runs\/backlog\/backlog-[0-9a-f]{32}\/task\.md$/);
    expect(done.warnings).toEqual([]);
    const launched = JSON.parse(readFileSync(join(repository, 'fake-runtime-args.json'), 'utf8')) as {
      args: string[];
      env: string[];
    };
    expect(launched.args).toEqual(expect.arrayContaining(['--start', 'claude', '--timeout', '60', '--workspace', repository]));
    expect(launched.args[launched.args.indexOf('--run-id') + 1]).toMatch(/^backlog-[0-9a-f]{32}$/);
    expect(launched.env.filter((name) => /^POSTGRES_/i.test(name))).toEqual([]);
  });

  it('refuses a second start while the task has a running run', async () => {
    const taskId = await createTask('Slow run');
    const first = await startRun(taskId, 'slow');
    expect(first.status).toBe(201);
    const second = await startRun(taskId, 'slow', 'codex');
    expect(second.status).toBe(409);
    expect(second.text).toMatch(/already has a running run/);
    await finished((first.body as { run: RunBody }).run.id);
  });

  it('records a failure event with its reason, and the task takes the status the runtime left', async () => {
    const taskId = await createTask('Failing run');
    const { run } = (await startRun(taskId, 'fail')).body as { run: RunBody };
    const done = await finished(run.id);
    expect(done).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(done.failureReason).toMatch(/claude subscription login could not be verified/);
    expect(await taskStatus(taskId)).toBe('todo');
  });

  it('fails a run whose runtime exits without a finish event, with the exit code and last output line', async () => {
    const taskId = await createTask('Crashing run');
    const { run } = (await startRun(taskId, 'crash')).body as { run: RunBody };
    const done = await finished(run.id);
    expect(done).toMatchObject({ status: 'failed', exitCode: 3 });
    expect(done.failureReason).toBe('The runtime ended without a finish event (exit code 3): fatal: the fake runtime crashed');
  });

  it('stores lines with an unknown schema or no JSON raw and unreadable, and goes on', async () => {
    const taskId = await createTask('Odd lines');
    const { run } = (await startRun(taskId, 'odd')).body as { run: RunBody };
    expect((await finished(run.id)).status).toBe('succeeded');
    const unreadable = (await events(run.id)).filter((event) => !event.readable);
    expect(unreadable.map((event) => [event.sequence, event.type, event.schemaVersion])).toEqual([
      [3, 'unreadable', 'bt-run-events/9'],
      [4, 'unreadable', 'unknown'],
    ]);
    expect(unreadable[1]?.payload).toEqual({ raw: 'not json' });
  });

  it('refuses a task at a gate, an unknown provider and an unknown task', async () => {
    const atReview = await createTask('Under review', 'review');
    expect((await startRun(atReview, 'switch')).status).toBe(409);
    const taskId = await createTask('Bad provider');
    const bad = await api.request('POST', `/tasks/${taskId}/runs`, { provider: 'gemini' });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ field: 'provider' });
    expect((await startRun('999999', 'switch')).status).toBe(404);
  });

  it('refuses a repository that the runtime has not initialised', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'backlog bare '));
    try {
      const project = await api.request('POST', '/projects', { name: 'Bare', repositoryPath: bare });
      const response = await api.request('POST', '/tasks', {
        projectId: (project.body as { id: string }).id,
        title: 'No handoff',
        role: 'developer',
      });
      const refused = await startRun((response.body as { id: string }).id, 'switch');
      expect(refused.status).toBe(409);
      expect(refused.text).toMatch(/not set up for runs/);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe('GET /tasks/:id/runs and /runs/:id', () => {
  it('lists a task\'s runs newest first and answers 404 for unknown ids', async () => {
    const taskId = await createTask('Listed runs');
    const { run } = (await startRun(taskId, 'switch')).body as { run: RunBody };
    await finished(run.id);
    const listed = (await api.request('GET', `/tasks/${taskId}/runs`)).body as RunBody[];
    expect(listed.map((item) => item.id)).toEqual([run.id]);
    expect((await api.request('GET', '/runs/999999')).status).toBe(404);
    expect((await api.request('GET', '/tasks/999999/runs')).status).toBe(404);
    expect((await api.request('GET', `/runs/${run.id}/events?after=x`)).status).toBe(400);
  });
});

describe('handoff round trip through a run (task 008)', () => {
  it('stores the handoff the agent writes at a checkpoint and at the end; the previous version is kept', async () => {
    const taskId = await createTask('Handoff run');
    await saveHandoff(api.testDb.db, taskId, {
      done: '', inProgress: 'Parser', nextSteps: 'Report', howToVerify: 'pnpm test', openQuestions: '', updatedBy: 'import',
    });
    const { run } = (await startRun(taskId, 'handoff')).body as { run: RunBody };

    // The checkpoint: the fake runtime holds the edited file for 1.5 s before going on.
    const deadline = Date.now() + 10_000;
    let checkpoint: { done: string; updatedBy: string } | undefined;
    while (Date.now() < deadline) {
      const current = ((await api.request('GET', `/tasks/${taskId}/handoff`)).body as { handoff: { done: string; updatedBy: string } }).handoff;
      if (current.done !== '') {
        checkpoint = current;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(checkpoint).toMatchObject({ done: 'Wrote the parser', updatedBy: 'claude' });

    const done = await finished(run.id);
    expect(done).toMatchObject({ status: 'succeeded', warnings: [] });
    expect(await taskStatus(taskId)).toBe('review');
    const { handoff, previous } = (await api.request('GET', `/tasks/${taskId}/handoff`)).body as {
      handoff: Record<string, string>;
      previous: Record<string, string>;
    };
    expect(handoff).toMatchObject({ done: 'Wrote the parser and the report', inProgress: 'Parser', nextSteps: 'Write the report', updatedBy: 'codex' });
    expect(previous).toMatchObject({ done: 'Wrote the parser', updatedBy: 'claude' });
  });

  it('leaves a complete task file that either provider can continue from when the API stops during a run', async () => {
    const stopped = await startTestApi(__dirname, { runtimeEntry: FAKE_RUNTIME, env: { BT_RUN_TIMEOUT_SECONDS: '60' } });
    let runDirectory: string | undefined;
    try {
      const project = await stopped.request('POST', '/projects', { name: 'Stopped', repositoryPath: repository });
      const created = await stopped.request('POST', '/tasks', {
        projectId: (project.body as { id: string }).id,
        title: 'Stopped API',
        role: 'developer',
        description: 'Why.\n\n## Notes\n\nKeep it small.',
        acceptanceCriteria: '- [x] Exported\n- [ ] Read back',
      });
      const taskId = (created.body as { id: string }).id;
      const handoff = { done: 'Export', inProgress: 'Reader', nextSteps: 'Tests\nthen docs', howToVerify: 'pnpm test', openQuestions: 'None' };
      await saveHandoff(stopped.testDb.db, taskId, { ...handoff, updatedBy: 'codex' });
      process.env.FAKE_RUNTIME_SCENARIO = 'interactive';
      const response = await stopped.request('POST', `/tasks/${taskId}/runs`, { provider: 'codex' });
      expect(response.status).toBe(201);
      const { run } = response.body as { run: RunBody };
      runDirectory = run.runDirectory;
      await stopped.close();

      // The runtime keeps running; the file it and the agent read is complete.
      const text = readFileSync(run.taskFile, 'utf8');
      const parsed = parseTaskFile(text);
      if (!parsed.ok) throw new Error(parsed.reason);
      expect(parsed.task).toMatchObject({
        title: 'Stopped API',
        description: 'Why.\n\n## Notes\n\nKeep it small.',
        acceptanceCriteria: '- [x] Exported\n- [ ] Read back',
      });
      expect(readRunTaskFile(text)).toEqual({ handoff, status: 'in_progress', warnings: [] });
      expect(text).toMatch(/^---\nid: \d+\nstatus: in_progress\nprovider: codex\n/);
    } finally {
      if (runDirectory !== undefined) {
        // Let the fake runtime finish, so it does not outlive the test.
        const deadline = Date.now() + 10_000;
        while (!existsSync(runDirectory) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
        writeFileSync(join(runDirectory, 'continue'), '');
        const events = join(runDirectory, 'events.jsonl');
        while (Date.now() < deadline + 10_000 && !/"run\.finished"[^\n]*\n$/.test(existsSync(events) ? readFileSync(events, 'utf8') : '')) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
    }
  });
});
