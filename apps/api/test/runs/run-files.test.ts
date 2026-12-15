import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Handoff, Task } from '../../src/database/schema';
import { lastLine, parseEventLine, readEventLines } from '../../src/runs/run-events-file';
import { newRunPaths, runtimeEnvironment, runtimeLaunch, taskFileText } from '../../src/runs/runtime-launch';

const folder = mkdtempSync(join(tmpdir(), 'backlog run files '));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const received = new Date('2026-12-15T12:00:00Z');

describe('parseEventLine', () => {
  it('reads an event of the known schema', () => {
    const event = parseEventLine('{"schema":"bt-run-events/1","seq":1,"time":"2026-12-15T10:00:00+00:00","type":"run.started"}', 1, received);
    expect(event).toMatchObject({ sequence: 1, type: 'run.started', readable: true, schemaVersion: 'bt-run-events/1' });
    expect(event.eventTime.toISOString()).toBe('2026-12-15T10:00:00.000Z');
  });

  it('keeps other lines raw and unreadable', () => {
    expect(parseEventLine('not json', 2, received)).toEqual({
      sequence: 2, schemaVersion: 'unknown', type: 'unreadable', payload: { raw: 'not json' }, eventTime: received, readable: false,
    });
    expect(parseEventLine('[1]', 3, received).readable).toBe(false);
    expect(parseEventLine('{"schema":"bt-run-events/2","type":"x","time":"2026-12-15T10:00:00Z"}', 4, received)).toMatchObject({
      readable: false, schemaVersion: 'bt-run-events/2', type: 'unreadable',
    });
    expect(parseEventLine('{"schema":"bt-run-events/1","type":"x","time":"yesterday"}', 5, received).readable).toBe(false);
  });
});

describe('readEventLines and lastLine', () => {
  it('returns complete lines only and the offset after them', () => {
    const path = join(folder, 'events.jsonl');
    expect(readEventLines(path, 0)).toEqual({ lines: [], nextOffset: 0 });
    writeFileSync(path, 'one\r\ntwo\nthr');
    const first = readEventLines(path, 0);
    expect(first).toEqual({ lines: ['one', 'two'], nextOffset: 9 });
    appendFileSync(path, 'ee\n');
    expect(readEventLines(path, first.nextOffset)).toEqual({ lines: ['three'], nextOffset: 15 });
  });

  it('finds the last non-empty line', () => {
    const path = join(folder, 'runtime.log');
    expect(lastLine(path)).toBeNull();
    writeFileSync(path, 'first\nlast one\n\n');
    expect(lastLine(path)).toBe('last one');
  });
});

describe('runtime launch', () => {
  const runs = { runtimeEntry: 'C:/runtime/src/run-task.ts', profile: 'C:/config/dev.json', timeoutSeconds: 900 };

  it('starts the runtime hidden and detached, with a timeout, the run id and the profile', () => {
    const paths = newRunPaths('C:/repo', '42', 'backlog-0123456789abcdef');
    const launch = runtimeLaunch(runs, 'C:/repo', paths, 'codex', 7, { PATH: 'x', POSTGRES_PASSWORD: 'secret', BT_AGENT_PROFILE: 'p' });
    expect(launch.command).toBe(process.execPath);
    expect(launch.args).toEqual([
      'C:/runtime/src/run-task.ts', '--workspace', 'C:/repo', '--task', 'docs/.agent-runs/backlog/task-42.md',
      '--start', 'codex', '--run-id', 'backlog-0123456789abcdef', '--timeout', '900', '--profile', 'C:/config/dev.json',
    ]);
    expect(launch.options).toMatchObject({ windowsHide: true, detached: true, cwd: 'C:/repo', stdio: ['ignore', 7, 7] });
    expect(launch.options.env).toEqual({ PATH: 'x' });
    expect(runtimeLaunch({ ...runs, profile: null }, 'C:/repo', paths, 'claude', 7).args).not.toContain('--profile');
  });

  it('keeps the API\'s own variables out of the agent environment', () => {
    expect(runtimeEnvironment({ HOME: 'h', POSTGRES_USER: 'u', API_PORT: '1', BT_RUNTIME_ENTRY: 'e', TEMP: 't' })).toEqual({ HOME: 'h', TEMP: 't' });
  });

  it('writes the task file the runtime reads', () => {
    const task = { title: 'Ship\nit', description: 'Why.', acceptanceCriteria: '- [ ] Works' } as Task;
    const handoff = { done: 'Model', inProgress: '', nextSteps: 'API\nthen UI', howToVerify: 'pnpm check', openQuestions: '' } as Handoff;
    expect(taskFileText(task, 'claude', handoff)).toBe(
      '---\nstatus: in_progress\nprovider: claude\n---\n\n# Ship it\n\nWhy.\n\n## Acceptance criteria\n\n- [ ] Works\n\n' +
        '## Handoff\n\n- **Done:** Model\n- **In progress:**\n- **Next steps:** API then UI\n- **How to verify:** pnpm check\n' +
        '- **Open questions / blockers:**\n',
    );
  });
});
