import { describe, expect, it } from 'vitest';
import { fitParts, handoffMessages, parseHandoffDraft, summaryMessages, type RunFacts } from '../../src/helper/prompts';

// Prompts and model input (task 013): built only from stored data, cut to the limit, drafts parsed strictly.
const run: RunFacts = {
  id: '7', status: 'succeeded', provider: 'codex', startedAt: new Date('2026-12-17T10:00:00Z'), finishedAt: new Date('2026-12-17T10:30:00Z'),
  finalMessage: 'Implemented the settings page.', commits: ['abc1234', 'def5678'], failureReason: null, warnings: [],
};

describe('model input', () => {
  it('keeps the first parts whole and cuts or drops later ones at the limit', () => {
    const text = fitParts([{ heading: 'A', text: 'short' }, { heading: 'B', text: 'x'.repeat(500) }, { heading: 'C', text: 'never' }], 100);
    expect(text.length).toBeLessThanOrEqual(100);
    expect(text).toContain('A:\nshort');
    expect(text).toContain('[cut]');
    expect(text).not.toContain('C:');
    expect(fitParts([{ heading: 'Empty', text: '  ' }, { heading: 'A', text: 'a' }], 100)).toBe('A:\na');
  });

  it('summarizes from the run facts and the newest events, says the answer is a draft, and stays within the limit', () => {
    const events = Array.from({ length: 50 }, (_, index) => ({ type: `step.${index}`, eventTime: new Date(Date.UTC(2026, 11, 17, 10, index)), payload: { index } }));
    const [system, user] = summaryMessages(run, events, 600);
    expect(system!.role).toBe('system');
    expect(system!.content).toContain('draft');
    expect(user!.content.length).toBeLessThanOrEqual(600);
    expect(user!.content).toContain('Commits: abc1234, def5678.');
    expect(user!.content).toContain('Implemented the settings page.');
    expect(user!.content).toContain('step.49');
    expect(user!.content).not.toContain('step.0 ');
  });

  it('drafts a handoff from the task, its current handoff and the latest run', () => {
    const handoff = { done: 'Old done', inProgress: '', nextSteps: 'Old next', howToVerify: '', openQuestions: '' };
    const [system, user] = handoffMessages({ title: 'Settings', status: 'review', acceptanceCriteria: 'Criteria' }, handoff, { ...run, summary: 'Short summary' }, 2000);
    expect(system!.content).toContain('draft');
    expect(user!.content).toContain('Settings (status review)');
    expect(user!.content).toContain('Done: Old done');
    expect(user!.content).toContain('Short summary');
    expect(user!.content).toContain('Criteria');
  });
});

describe('handoff draft answer', () => {
  it('takes the five fields, trimmed, also inside a code fence', () => {
    const fields = { done: ' a ', inProgress: '', nextSteps: 'b', howToVerify: 'c', openQuestions: '' };
    expect(parseHandoffDraft(JSON.stringify(fields))).toEqual({ ...fields, done: 'a' });
    expect(parseHandoffDraft(`\`\`\`json\n${JSON.stringify(fields)}\n\`\`\``)).toEqual({ ...fields, done: 'a' });
  });

  it('refuses anything else', () => {
    expect(parseHandoffDraft('not json')).toBeUndefined();
    expect(parseHandoffDraft('[]')).toBeUndefined();
    expect(parseHandoffDraft('{"done": 1}')).toBeUndefined();
    expect(parseHandoffDraft('{"done": "a"}')).toBeUndefined();
  });
});
