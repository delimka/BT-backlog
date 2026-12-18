import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Handoff, Task } from '../../src/database/schema';
import { parseTaskFile } from '../../src/import/task-file';
import { readRunTaskFile, taskFileText, writeFileAtomic } from '../../src/runs/run-task-file';

const folder = mkdtempSync(join(tmpdir(), 'backlog task file '));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const task = {
  id: '42',
  title: 'Ship\nit',
  role: 'developer',
  priority: 'high',
  description: 'Why it matters.\n\n## Notes\n\nKeep the API stable.\n\n```md\n## Handoff\n```',
  acceptanceCriteria: '- [x] Model stored\n- [ ] API answers 404\n  for unknown ids',
} as Task;

const handoff = {
  done: 'Schema and migration\n\n- 1a2b3c migration\n  - nested detail',
  inProgress: '',
  nextSteps: 'API\nthen UI',
  howToVerify: '`pnpm check`',
  openQuestions: 'None',
  updatedAt: new Date('2026-12-15T10:00:00Z'),
  updatedBy: 'codex',
} as Handoff;

const fields = (value: Handoff) => ({
  done: value.done,
  inProgress: value.inProgress,
  nextSteps: value.nextSteps,
  howToVerify: value.howToVerify,
  openQuestions: value.openQuestions,
});

/** A valid run task file whose handoff section is replaced. */
const withHandoff = (section: string) => {
  const text = taskFileText(task, 'claude', handoff);
  // The last one: the description has a "## Handoff" line inside a code block.
  return text.slice(0, text.lastIndexOf('## Handoff')) + section;
};

describe('taskFileText', () => {
  it('writes front matter, title, description, criteria and every handoff label', () => {
    expect(taskFileText(task, 'claude', handoff)).toBe(
      '---\nid: 42\nstatus: in_progress\nprovider: claude\nrole: developer\npriority: high\n---\n\n# Ship it\n\n' +
        `${task.description}\n\n## Acceptance criteria\n\n${task.acceptanceCriteria}\n\n## Handoff\n\n` +
        '_Keep the five labels below and update their text; the backlog stores this section after each change._\n\n' +
        '- **Done:** Schema and migration\n\n  - 1a2b3c migration\n    - nested detail\n- **In progress:**\n' +
        '- **Next steps:** API\n  then UI\n- **How to verify:** `pnpm check`\n- **Open questions / blockers:** None\n' +
        '- **Last updated:** 2026-12-15T10:00:00.000Z by codex\n',
    );
  });

  it('round trip: the file reads back the same description, criteria with their checked state, and handoff', () => {
    const text = taskFileText(task, 'codex', handoff);
    const parsed = parseTaskFile(text);
    expect(parsed).toMatchObject({ ok: true, task: { title: 'Ship it', description: task.description, acceptanceCriteria: task.acceptanceCriteria } });
    expect(readRunTaskFile(text)).toEqual({ handoff: fields(handoff), status: 'in_progress', warnings: [] });
  });

  it('writes empty labels for a task without a handoff; that file stores nothing', () => {
    const text = taskFileText({ ...task, description: '', acceptanceCriteria: '' }, 'claude', undefined);
    expect(text).toContain('## Handoff\n\n_Keep');
    expect(text).toContain('- **Done:**\n- **In progress:**\n- **Next steps:**\n- **How to verify:**\n- **Open questions / blockers:**\n- **Last updated:**\n');
    // Intact but empty: the worker decides (it never stores an empty handoff).
    expect(readRunTaskFile(text)).toEqual({
      handoff: { done: '', inProgress: '', nextSteps: '', howToVerify: '', openQuestions: '' },
      status: 'in_progress',
      warnings: [],
    });
  });
});

describe('readRunTaskFile', () => {
  it('reads the handoff an agent edited and a valid status', () => {
    const text = withHandoff(
      '## Handoff\n\n- **Done:** API\n- **In progress:**\n- **Next steps:** UI\n- **How to verify:** pnpm test\n' +
        '- **Open questions / blockers:**\n- **Last updated:** 2026-12-15 by claude\n',
    ).replace('status: in_progress', 'status: review');
    expect(readRunTaskFile(text)).toEqual({
      handoff: { done: 'API', inProgress: '', nextSteps: 'UI', howToVerify: 'pnpm test', openQuestions: '' },
      status: 'review',
      warnings: [],
    });
  });

  it('drops spaces and tabs at line ends of handoff values, as the export does', () => {
    const text = withHandoff(
      '## Handoff\n\n- **Done:** API \t\n  then tests  \n\t\n  then docs\n- **In progress:**\t\n- **Next steps:** UI\n- **How to verify:** pnpm test\n' +
        '- **Open questions / blockers:**\n- **Last updated:** 2026-12-15 by claude\n',
    );
    expect(readRunTaskFile(text).handoff).toEqual({ done: 'API\nthen tests\n\nthen docs', inProgress: '', nextSteps: 'UI', howToVerify: 'pnpm test', openQuestions: '' });
  });

  it.each([
    ['no handoff section','## Notes\n\nNothing here.\n', /no "## Handoff" section/],
    ['a missing label', '## Handoff\n\n- **Done:** API\n- **Next steps:** UI\n- **How to verify:** x\n- **Open questions:**\n', /label missing: "In progress"/],
    ['a repeated label', '## Handoff\n\n- **Done:** A\n- **Done:** B\n- **In progress:**\n- **Next steps:**\n- **How to verify:**\n- **Open questions:**\n', /"Done" label appears 2 times/],
    ['text without a label', '## Handoff\n\nI rewrote everything as prose.\n', /no template label/],
    ['two handoff sections', '## Handoff\n\n- **Done:** A\n\n## Handoff\n\n- **Done:** B\n', /2 "## Handoff" sections/],
  ])('refuses a handoff with %s and says why', (_name, section, reason) => {
    const read = readRunTaskFile(withHandoff(section));
    expect(read.handoff).toBeUndefined();
    expect(read.status).toBe('in_progress');
    expect(read.warnings).toHaveLength(1);
    expect(read.warnings[0]).toMatch(reason);
    expect(read.warnings[0]).toMatch(/the previous one is kept/);
  });

  it('refuses a file it cannot read', () => {
    expect(readRunTaskFile('# No front matter\n')).toEqual({
      handoff: undefined,
      status: undefined,
      warnings: ['The task file could not be read (no front matter: the file does not start with ---); the handoff was not stored and the previous one is kept.'],
    });
  });

  it('ignores a status outside the app\'s list, or none, with a warning, and still reads the handoff', () => {
    const blocked = readRunTaskFile(taskFileText(task, 'claude', handoff).replace('status: in_progress', 'status: blocked'));
    expect(blocked).toEqual({
      handoff: fields(handoff),
      status: undefined,
      warnings: ['The status "blocked" written for the task is not a valid status and was ignored.'],
    });
    const none = readRunTaskFile(taskFileText(task, 'claude', handoff).replace('status: in_progress\n', ''));
    expect(none.status).toBeUndefined();
    expect(none.warnings).toEqual(['The task file has no status; the task status was not changed from it.']);
  });
});

describe('writeFileAtomic', () => {
  it('replaces the file and leaves no temporary file', () => {
    const path = join(folder, 'task.md');
    writeFileAtomic(path, 'first\n');
    writeFileAtomic(path, 'second\n');
    expect(readFileSync(path, 'utf8')).toBe('second\n');
    expect(readdirSync(folder)).toEqual(['task.md']);
  });

  it('removes the temporary file when the rename fails', () => {
    // Renaming a file over a folder fails on every platform.
    const target = join(folder, 'a-folder');
    mkdirSync(target);
    expect(() => writeFileAtomic(target, 'x')).toThrow();
    expect(readdirSync(folder).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});
