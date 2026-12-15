import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseImportArgs } from '../../src/import/import-args';
import { mapRole, mapStatus, parseTaskFile, type ParsedTaskFile } from '../../src/import/task-file';

const FIXTURES = join(__dirname, '..', 'fixtures', 'import', 'products');

function parseFixture(path: string): ParsedTaskFile {
  const result = parseTaskFile(readFileSync(join(FIXTURES, path), 'utf8'));
  if (!result.ok) throw new Error(`expected ${path} to parse: ${result.reason}`);
  return result.task;
}

describe('parseTaskFile', () => {
  it('maps a complete file: fields, description, checked criteria and handoff', () => {
    const task = parseFixture('alpha/tasks/001-complete.md');
    expect(task).toMatchObject({ title: 'Build the importer', role: 'developer', status: 'review', priority: 'medium' });
    expect(task.description).toBe('## Context\n\nWhy this task exists.\n\n## Notes\n\nNever write to the source files.');
    expect(task.acceptanceCriteria).toBe('- [x] Reads every file\n- [ ] Writes a report\n- [X] Keeps checked boxes');
    expect(task.handoff).toEqual({
      done: '(on branch `task/001`): parser and report.\n- New: `import-tasks.ts`\n\n2026-12-15 (claude): follow-up note',
      inProgress: 'fixtures',
      nextSteps: 'run it on the real folder',
      howToVerify: '`pnpm test`',
      openQuestions: 'none',
      updatedBy: 'codex',
    });
    expect(task.mappings).toEqual(['handoff: 1 entry without a template label kept under Done']);
  });

  it('imports a file without a handoff and says so', () => {
    const task = parseFixture('alpha/tasks/002-missing-handoff.md');
    expect(task.title).toBe('No handoff yet');
    expect(task.status).toBe('done');
    expect(task.handoff).toBeUndefined();
    expect(task.mappings).toContain('role "researcher, then designer" -> researcher');
    expect(task.mappings).toContain('no ## Handoff section: no handoff stored');
  });

  it('maps an unknown status and role by the table and reports both', () => {
    const task = parseFixture('alpha/tasks/003-unknown-status.md');
    expect(task).toMatchObject({ status: 'todo', role: 'developer', priority: 'high', description: 'Body text without sections.' });
    expect(task.handoff).toBeUndefined();
    expect(task.mappings).toEqual([
      'status "blocked" -> todo',
      'role "wizard" is unknown -> developer',
      '## Handoff section is empty: no handoff stored',
    ]);
  });

  it('fails a file with broken front matter, naming the line', () => {
    const result = parseTaskFile(readFileSync(join(FIXTURES, 'beta/tasks/001-broken-front-matter.md'), 'utf8'));
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/^front matter line 3 is not "key: value"/) as string });
  });

  it('fails a file without front matter', () => {
    const result = parseTaskFile(readFileSync(join(FIXTURES, 'beta/tasks/002-no-front-matter.md'), 'utf8'));
    expect(result).toEqual({ ok: false, reason: 'no front matter: the file does not start with ---' });
  });

  it('fails unclosed front matter and a file with no title', () => {
    expect(parseTaskFile('---\ntitle: Open\n')).toEqual({ ok: false, reason: 'front matter is not closed with ---' });
    expect(parseTaskFile('---\nstatus: todo\n---\nText')).toMatchObject({ ok: false, reason: /^no title/ });
  });

  it('reads Windows line endings and a byte order mark', () => {
    const result = parseTaskFile(
      '\uFEFF---\r\ntitle: Windows\r\nstatus: in progress\r\nrole: qa-engineer\r\n---\r\n\r\n## Acceptance criteria\r\n\r\n- [x] CRLF read\r\n',
    );
    expect(result).toMatchObject({
      ok: true,
      task: { title: 'Windows', status: 'in_progress', role: 'qa-engineer', acceptanceCriteria: '- [x] CRLF read' },
    });
  });

  it('takes the title from the # heading when the front matter has none', () => {
    const result = parseTaskFile('---\nstatus: done\n---\n\n# 007 - From heading\n\nText\n');
    expect(result).toMatchObject({ ok: true, task: { title: '007 - From heading', description: 'Text' } });
  });

  it('does not treat a ## line inside a code block as a section', () => {
    const result = parseTaskFile('---\ntitle: Code\n---\n\n## Context\n\n```md\n## Handoff\n```\n');
    expect(result).toMatchObject({ ok: true, task: { description: '## Context\n\n```md\n## Handoff\n```', handoff: undefined } });
  });
});

describe('status and role mapping', () => {
  it.each([
    ['todo', 'todo', undefined],
    ['done', 'done', undefined],
    ['  Done  # finished', 'done', undefined],
    ['in-progress', 'in_progress', undefined],
    ['blocked', 'todo', 'status "blocked" -> todo'],
    ['finished', 'done', 'status "finished" -> done'],
    ['', 'todo', 'status empty or missing -> todo'],
    ['later', 'todo', 'status "later" is unknown -> todo'],
  ])('status %j -> %s', (raw, status, mapping) => {
    expect(mapStatus(raw)).toEqual({ status, mapping });
  });

  it.each([
    ['cto', 'cto', undefined],
    ['QA-Engineer', 'qa-engineer', undefined],
    ['designer / developer', 'designer', 'role "designer / developer" -> designer'],
    [undefined, 'developer', 'role empty or missing -> developer'],
  ])('role %j -> %s', (raw, role, mapping) => {
    expect(mapRole(raw)).toEqual({ role, mapping });
  });
});

describe('import command arguments', () => {
  it('reads the root and an optional database', () => {
    expect(parseImportArgs(['C:/labs'])).toEqual({ root: 'C:/labs', database: undefined });
    expect(parseImportArgs(['--', 'C:/labs', '--database', 'other_db'])).toEqual({ root: 'C:/labs', database: 'other_db' });
  });

  it.each([
    [[], 'Give the folder to import from'],
    [['a', 'b'], 'Only one root folder can be given; got also b'],
    [['a', '--force'], 'Unknown option: --force'],
    [['a', '--database', 'Bad-Name'], '--database needs a name of lowercase letters, digits and underscores'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseImportArgs(argv)).toThrow(message);
  });
});
