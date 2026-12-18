import { createHash } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import type { Handoff, Task } from '../database/schema';
import type { Provider, TaskStatus } from '../database/vocabulary';
import { normaliseHandoffText } from '../handoffs/handoff-text';
import { HANDOFF_FIELDS, type HandoffFields } from '../handoffs/handoffs.repository';
import { parseTaskFile, type HandoffField } from '../import/task-file';

/**
 * The task file of a run (task 008): the database is the source, the agent reads and edits this file. The worker
 * writes it before the run and reads its handoff and status back whenever it changes and when the run ends.
 * The format is the studio's task template (BT Labs `docs/templates/task.md`), read by `parseTaskFile`.
 */

const LABELS: Readonly<Record<HandoffField, string>> = {
  done: 'Done',
  inProgress: 'In progress',
  nextSteps: 'Next steps',
  howToVerify: 'How to verify',
  openQuestions: 'Open questions / blockers',
};

/**
 * Continuation lines of a list item are indented by the marker's width (`- `); blank lines stay empty. The value is
 * written under the same rule the parser applies (`normaliseHandoffText`), so reading the file back gives it unchanged.
 */
function listItem(label: string, value: string): string[] {
  const [first = '', ...rest] = normaliseHandoffText(value).split('\n');
  return [`- **${label}:** ${first}`.trimEnd(), ...rest.map((line) => (line.trim() === '' ? '' : `  ${line}`))];
}

/** One line: a front matter value or heading cannot hold a line break. */
const flat = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').trim();

/**
 * The task as the runtime and the agent read it. Front matter: `status` and `provider` unquoted (the runtime
 * rewrites both), the task id, role and priority. Then the title, the description, the acceptance criteria and
 * the current handoff with every template label, so the agent edits the values in place.
 */
export function taskFileText(task: Task, provider: Provider, handoff: Handoff | undefined): string {
  const parts = [
    '---',
    `id: ${task.id}`,
    'status: in_progress',
    `provider: ${provider}`,
    `role: ${task.role}`,
    `priority: ${task.priority}`,
    '---',
    '',
    `# ${flat(task.title)}`,
    '',
  ];
  if (task.description.trim() !== '') parts.push(task.description.trim(), '');
  if (task.acceptanceCriteria.trim() !== '') parts.push('## Acceptance criteria', '', task.acceptanceCriteria.trim(), '');
  parts.push('## Handoff', '', '_Keep the five labels below and update their text; the backlog stores this section after each change._', '');
  for (const field of HANDOFF_FIELDS) parts.push(...listItem(LABELS[field], handoff === undefined ? '' : handoff[field]));
  parts.push(handoff === undefined ? '- **Last updated:**' : `- **Last updated:** ${handoff.updatedAt.toISOString()} by ${handoff.updatedBy}`);
  return parts.join('\n') + '\n';
}

export function digest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Writes the file through a temporary file and a rename, so a process stopped while writing leaves the previous
 * complete file or the new complete file, never a partial one.
 */
export function writeFileAtomic(path: string, text: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text, 'utf8');
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export interface RunTaskFile {
  /** The handoff to store; undefined when the section is missing or damaged (see warnings). */
  handoff: HandoffFields | undefined;
  /** The status the agent wrote, if it is one of the app's statuses. */
  status: TaskStatus | undefined;
  warnings: string[];
}

/** The same text for a status read from the file and one the runtime reported, so a run shows it once. */
export function invalidStatusWarning(status: string): string {
  return `The status "${status}" written for the task is not a valid status and was ignored.`;
}

export const NOT_STORED = 'the handoff was not stored and the previous one is kept';

/**
 * Reads the handoff and status an agent left in a run's task file. A damaged handoff section (missing, repeated,
 * a label missing or repeated, text outside the labels) is refused as a whole, so it can never replace a good
 * handoff; so is a status outside the app's list. An intact section with every value empty is returned as such:
 * whether it may replace the stored handoff depends on that handoff (see the worker).
 */
export function readRunTaskFile(text: string): RunTaskFile {
  const parsed = parseTaskFile(text);
  if (!parsed.ok) return { handoff: undefined, status: undefined, warnings: [`The task file could not be read (${parsed.reason}); ${NOT_STORED}.`] };
  const { task } = parsed;
  const warnings: string[] = [];

  let status: TaskStatus | undefined;
  if (task.statusValid) status = task.status;
  else if (task.writtenStatus === '') warnings.push('The task file has no status; the task status was not changed from it.');
  else warnings.push(invalidStatusWarning(task.writtenStatus));

  const shape = task.handoffShape;
  const problems: string[] = [];
  if (shape.sections === 0) problems.push('it has no "## Handoff" section');
  if (shape.sections > 1) problems.push(`it has ${shape.sections} "## Handoff" sections`);
  if (shape.sections > 0) {
    const count = (field: HandoffField) => shape.labels.filter((label) => label === field).length;
    const missing = HANDOFF_FIELDS.filter((field) => count(field) === 0).map((field) => `"${LABELS[field]}"`);
    if (missing.length > 0) problems.push(`label${missing.length === 1 ? '' : 's'} missing: ${missing.join(', ')}`);
    for (const field of HANDOFF_FIELDS) {
      if (count(field) > 1) problems.push(`the "${LABELS[field]}" label appears ${count(field)} times`);
    }
    if (shape.unlabelled > 0) problems.push(`${shape.unlabelled} entr${shape.unlabelled === 1 ? 'y has' : 'ies have'} no template label`);
  }
  if (problems.length > 0) {
    warnings.push(`The task file's handoff is malformed (${problems.join('; ')}); ${NOT_STORED}.`);
    return { handoff: undefined, status, warnings };
  }
  // Every label is there and every value is empty (`parseHandoff` then returns nothing).
  const empty: HandoffFields = { done: '', inProgress: '', nextSteps: '', howToVerify: '', openQuestions: '' };
  const { updatedBy: _author, ...fields } = task.handoff ?? { ...empty, updatedBy: undefined };
  return { handoff: fields, status, warnings };
}
