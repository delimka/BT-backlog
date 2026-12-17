import { HANDOFF_FIELDS, type HandoffFields } from '../handoffs/handoffs.repository';
import type { ChatMessage } from './ollama-client';

/**
 * Every prompt the local model helper sends (task 013), and the input built for it. The input comes only from what
 * the database already holds about a run or a task; nothing is read from files. It is cut to the configured number
 * of characters, keeping the most useful parts first.
 */

const SUMMARY_SYSTEM = [
  'You summarize one run of an AI coding agent for the project owner.',
  'Write at most five short plain-text lines: what was done, the result, the commits, and any failure or open problem.',
  'Use only the facts given and do not guess. Your answer is a draft that the owner checks.',
].join(' ');

const HANDOFF_SYSTEM = [
  'You draft the handoff of a software task from its latest agent run, for the next agent that continues it.',
  'Answer with a JSON object with the string fields done, inProgress, nextSteps, howToVerify and openQuestions:',
  'one to three short plain-text lines each, or an empty string when the facts say nothing about it.',
  'Use only the facts given and do not invent commands, results or commits. Your answer is a draft that the owner edits.',
].join(' ');

/** The structured output Ollama is asked for when drafting a handoff: the five fields as strings. */
export const HANDOFF_FORMAT: Record<string, unknown> = {
  type: 'object',
  properties: Object.fromEntries(HANDOFF_FIELDS.map((field) => [field, { type: 'string' }])),
  required: [...HANDOFF_FIELDS],
};

const HANDOFF_LABELS: Readonly<Record<keyof HandoffFields, string>> = {
  done: 'Done',
  inProgress: 'In progress',
  nextSteps: 'Next steps',
  howToVerify: 'How to verify',
  openQuestions: 'Open questions / blockers',
};

/** Marks text that was cut to fit the input limit. */
const CUT = ' [cut]';

/** A part of the input: a heading and its text. Parts are kept in order; the first ones get room first. */
interface Part {
  heading: string;
  text: string;
}

/**
 * Joins the parts into at most `limit` characters. Parts are given room in order, so the facts listed first are
 * kept whole and later ones are cut (marked) or left out when nothing is left.
 */
export function fitParts(parts: readonly Part[], limit: number): string {
  const out: string[] = [];
  let left = limit;
  for (const part of parts) {
    if (part.text.trim() === '') continue;
    const head = `${part.heading}:\n`;
    const room = left - head.length - 2;
    if (room <= CUT.length) break;
    const body = part.text.length <= room ? part.text : `${part.text.slice(0, room - CUT.length)}${CUT}`;
    out.push(`${head}${body}`);
    left -= head.length + body.length + 2;
  }
  return out.join('\n\n');
}

export interface RunFacts {
  id: string;
  status: string;
  provider: string;
  startedAt: Date;
  finishedAt: Date | null;
  finalMessage: string | null;
  commits: string[];
  failureReason: string | null;
  warnings: string[];
}

export interface EventFacts {
  type: string;
  eventTime: Date;
  payload: unknown;
}

function runFactsText(run: RunFacts): string {
  return [
    `Run ${run.id}: status ${run.status}, last provider ${run.provider}, started ${run.startedAt.toISOString()}` +
      (run.finishedAt === null ? '' : `, finished ${run.finishedAt.toISOString()}`) + '.',
    run.commits.length === 0 ? 'Commits: none recorded.' : `Commits: ${run.commits.join(', ')}.`,
  ].join('\n');
}

/** One line per event, newest first, so cutting the text to fit drops the oldest events. */
function newestFirst(events: readonly EventFacts[]): string {
  return [...events].reverse().map((event) => `${event.eventTime.toISOString()} ${event.type} ${JSON.stringify(event.payload)}`).join('\n');
}

export function summaryMessages(run: RunFacts, events: readonly EventFacts[], limit: number): ChatMessage[] {
  const input = fitParts([
    { heading: 'Run', text: runFactsText(run) },
    { heading: 'Failure reason', text: run.failureReason ?? '' },
    { heading: 'Warnings', text: run.warnings.join('\n') },
    { heading: 'Final message of the agent', text: run.finalMessage ?? '' },
    { heading: 'Last events, newest first', text: newestFirst(events) },
  ], limit);
  return [{ role: 'system', content: SUMMARY_SYSTEM }, { role: 'user', content: input }];
}

export interface TaskFacts {
  title: string;
  status: string;
  acceptanceCriteria: string;
}

export function handoffMessages(task: TaskFacts, handoff: HandoffFields | undefined, run: RunFacts & { summary: string | null }, limit: number): ChatMessage[] {
  const current = handoff === undefined ? '' : HANDOFF_FIELDS.map((field) => `${HANDOFF_LABELS[field]}: ${handoff[field]}`).join('\n');
  const input = fitParts([
    { heading: 'Task', text: `${task.title} (status ${task.status})` },
    { heading: 'Latest run', text: runFactsText(run) },
    { heading: 'Failure reason', text: run.failureReason ?? '' },
    { heading: 'Final message of the agent', text: run.finalMessage ?? '' },
    { heading: 'Summary of the run', text: run.summary ?? '' },
    { heading: 'Current handoff', text: current },
    { heading: 'Acceptance criteria', text: task.acceptanceCriteria },
  ], limit);
  return [{ role: 'system', content: HANDOFF_SYSTEM }, { role: 'user', content: input }];
}

/** The handoff fields from the model's JSON answer; undefined when it is not the object asked for. */
export function parseHandoffDraft(text: string): HandoffFields | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!HANDOFF_FIELDS.every((field) => typeof record[field] === 'string')) return undefined;
  return Object.fromEntries(HANDOFF_FIELDS.map((field) => [field, (record[field] as string).trim()])) as unknown as HandoffFields;
}
