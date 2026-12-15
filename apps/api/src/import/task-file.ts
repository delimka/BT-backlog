import { TASK_PRIORITIES, TASK_STATUSES, type Role, type TaskPriority, type TaskStatus } from '../database/vocabulary';
import { ROLES } from '../tasks/tasks.input';

/**
 * Parser for the studio's markdown task files (`docs/templates/task.md` of BT Labs): front matter, a `# title`,
 * sections, an `## Acceptance criteria` checklist and a `## Handoff` list. Pure functions, no file access, so the
 * import and its tests share them. The import never writes to a source file.
 */

export interface ParsedHandoff {
  done: string;
  inProgress: string;
  nextSteps: string;
  howToVerify: string;
  openQuestions: string;
  /** The author named in "Last updated: … by <author>", or undefined. */
  updatedBy: string | undefined;
}

export interface ParsedTaskFile {
  title: string;
  role: Role;
  status: TaskStatus;
  priority: TaskPriority;
  description: string;
  acceptanceCriteria: string;
  /** Undefined when the file has no handoff section or every handoff field is empty. */
  handoff: ParsedHandoff | undefined;
  /** Every value that was changed to fit the app, in words, for the import report. */
  mappings: string[];
}

export type ParseResult = { ok: true; task: ParsedTaskFile } | { ok: false; reason: string };

/**
 * How statuses written in task files map to the app's statuses. Values are compared after lower-casing and
 * turning spaces and hyphens into underscores. A value missing from this table and from the app's list
 * becomes `todo`, and the report says so.
 */
export const STATUS_MAPPING: Readonly<Record<string, TaskStatus>> = {
  blocked: 'todo',
  open: 'todo',
  draft: 'todo',
  planned: 'todo',
  backlog: 'todo',
  wip: 'in_progress',
  started: 'in_progress',
  in_review: 'review',
  qa: 'review',
  waiting: 'waiting_for_approval',
  waiting_approval: 'waiting_for_approval',
  needs_approval: 'waiting_for_approval',
  quota: 'waiting_for_quota',
  finished: 'done',
  complete: 'done',
  completed: 'done',
  closed: 'done',
  merged: 'done',
  shipped: 'done',
  canceled: 'cancelled',
  withdrawn: 'cancelled',
  dropped: 'cancelled',
};

/** Role used when the file names none of the app's roles. */
export const DEFAULT_ROLE: Role = 'developer';

type HandoffField = Exclude<keyof ParsedHandoff, 'updatedBy'>;

/** Bold labels of the handoff list, matched at the start of the label (`Done (uncommitted):` is `done`). */
const HANDOFF_LABELS: readonly [RegExp, HandoffField | 'lastUpdated'][] = [
  [/^done\b/, 'done'],
  [/^in progress\b/, 'inProgress'],
  [/^next steps?\b/, 'nextSteps'],
  [/^how to verify\b/, 'howToVerify'],
  [/^(open questions?(\s*\/\s*blockers?)?|blockers?)\b/, 'openQuestions'],
  [/^last updated\b/, 'lastUpdated'],
];

const FRONT_MATTER_LINE = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/;

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed.at(-1) === trimmed[0]) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Removes a YAML comment (`  # …`) from a value that is a single word, such as `status: todo  # todo | done`. */
function withoutComment(value: string): string {
  const index = value.search(/\s#/);
  return (index === -1 ? value : value.slice(0, index)).trim();
}

/** Reads the simple `key: value` front matter the studio's task files use. Lists (`[a, b]`) are kept as text. */
function parseFrontMatter(lines: readonly string[]): { ok: true; fields: Map<string, string> } | { ok: false; reason: string } {
  const fields = new Map<string, string>();
  for (const [index, line] of lines.entries()) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    // Indented lines continue a YAML list or block; the fields the import needs are all on one line.
    if (/^\s/.test(line)) continue;
    const match = FRONT_MATTER_LINE.exec(line);
    if (match === null) {
      return { ok: false, reason: `front matter line ${index + 2} is not "key: value": ${line.slice(0, 80)}` };
    }
    fields.set(match[1]!.toLowerCase(), match[2] ?? '');
  }
  return { ok: true, fields };
}

interface Section {
  heading: string;
  lines: string[];
}

/** Splits the body into the text before the first `## ` heading and the `## ` sections. */
function splitSections(lines: readonly string[]): { intro: string[]; sections: Section[] } {
  const intro: string[] = [];
  const sections: Section[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading !== null) {
      sections.push({ heading: heading[1]!, lines: [] });
    } else if (sections.length === 0) {
      intro.push(line);
    } else {
      sections.at(-1)!.lines.push(line);
    }
  }
  return { intro, sections };
}

function trimBlock(lines: readonly string[]): string {
  return lines.join('\n').replace(/^\s*\n/, '').trimEnd();
}

function isSection(section: Section, name: RegExp): boolean {
  return name.test(section.heading.trim().toLowerCase());
}

/** Lowercase, spaces and hyphens as underscores: `In progress` and `in-progress` both become `in_progress`. */
function normaliseStatus(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function mapStatus(raw: string | undefined): { status: TaskStatus; mapping: string | undefined } {
  const value = normaliseStatus(withoutComment(unquote(raw ?? '')));
  if (value === '') return { status: 'todo', mapping: 'status empty or missing -> todo' };
  if ((TASK_STATUSES as readonly string[]).includes(value)) return { status: value as TaskStatus, mapping: undefined };
  const mapped = STATUS_MAPPING[value];
  if (mapped !== undefined) return { status: mapped, mapping: `status "${value}" -> ${mapped}` };
  return { status: 'todo', mapping: `status "${value}" is unknown -> todo` };
}

export function mapRole(raw: string | undefined): { role: Role; mapping: string | undefined } {
  const value = withoutComment(unquote(raw ?? '')).toLowerCase();
  if ((ROLES as readonly string[]).includes(value)) return { role: value as Role, mapping: undefined };
  // "researcher, then designer": the first known role is the one that starts the task.
  const known = value
    .split(/,|;|\/|\bthen\b|\band\b|\s+/)
    .map((part) => part.trim())
    .find((part) => (ROLES as readonly string[]).includes(part));
  if (known !== undefined) return { role: known as Role, mapping: `role "${value}" -> ${known}` };
  const shown = value === '' ? 'empty or missing' : `"${value}" is unknown`;
  return { role: DEFAULT_ROLE, mapping: `role ${shown} -> ${DEFAULT_ROLE}` };
}

function mapPriority(raw: string | undefined): { priority: TaskPriority; mapping: string | undefined } {
  const value = withoutComment(unquote(raw ?? '')).toLowerCase();
  if (value === '') return { priority: 'medium', mapping: undefined };
  if ((TASK_PRIORITIES as readonly string[]).includes(value)) return { priority: value as TaskPriority, mapping: undefined };
  return { priority: 'medium', mapping: `priority "${value}" is unknown -> medium` };
}

/** Removes the smallest common indentation from continuation lines, so nested lists keep their shape. */
function dedent(lines: readonly string[]): string[] {
  const indents = lines.filter((line) => line.trim() !== '').map((line) => /^\s*/.exec(line)![0].length);
  const common = indents.length === 0 ? 0 : Math.min(...indents);
  return lines.map((line) => line.slice(common));
}

/**
 * Reads the `## Handoff` list: `- **Label:** text` items, each followed by indented continuation lines. Items
 * whose label is not one of the template's (dated notes, for example) are kept under "Done" and reported.
 */
export function parseHandoff(lines: readonly string[], mappings: string[]): ParsedHandoff | undefined {
  const values: Record<HandoffField, string[]> = { done: [], inProgress: [], nextSteps: [], howToVerify: [], openQuestions: [] };
  let updatedBy: string | undefined;
  let current: { field: HandoffField; lines: string[] } | undefined;
  const items: { field: HandoffField; lines: string[] }[] = [];
  let extra = 0;

  for (const line of lines) {
    const item = /^[-*]\s+\*\*(.+?)\*\*:?\s*(.*)$/.exec(line);
    if (item !== null) {
      const label = item[1]!.replace(/:\s*$/, '').trim();
      const rest = item[2]!.trim();
      const known = HANDOFF_LABELS.find(([pattern]) => pattern.test(label.toLowerCase()));
      if (known?.[1] === 'lastUpdated') {
        updatedBy = /\bby\s+([A-Za-z][\w.-]*)/.exec(rest)?.[1]?.toLowerCase();
        current = undefined;
        continue;
      }
      if (known === undefined) {
        extra += 1;
        current = { field: 'done', lines: [`${label}: ${rest}`.trim()] };
      } else {
        // A label with extra words ("Done (uncommitted, on branch x):") keeps those words in the text.
        const qualifier = label.slice(label.toLowerCase().match(known[0])![0].length).trim();
        current = { field: known[1], lines: [qualifier === '' ? rest : `${qualifier}: ${rest}`.trim()] };
      }
      items.push(current);
      continue;
    }
    if (current !== undefined && (line.trim() === '' || /^\s/.test(line))) {
      current.lines.push(line);
      continue;
    }
    // Template hint (`_Updated by the agent…_`) and stray text outside the list.
    if (line.trim() === '' || /^_.*_$/.test(line.trim())) continue;
    extra += 1;
    current = { field: 'done', lines: [line.trim()] };
    items.push(current);
  }

  for (const item of items) {
    const [first = '', ...rest] = item.lines;
    const text = [first, ...dedent(rest)].join('\n').trim();
    if (text !== '') values[item.field].push(text);
  }
  if (extra > 0) mappings.push(`handoff: ${extra} entr${extra === 1 ? 'y' : 'ies'} without a template label kept under Done`);

  const handoff: ParsedHandoff = {
    done: values.done.join('\n\n'),
    inProgress: values.inProgress.join('\n\n'),
    nextSteps: values.nextSteps.join('\n\n'),
    howToVerify: values.howToVerify.join('\n\n'),
    openQuestions: values.openQuestions.join('\n\n'),
    updatedBy,
  };
  const empty = (Object.keys(values) as HandoffField[]).every((field) => handoff[field] === '');
  return empty ? undefined : handoff;
}

/** Parses one task file. Failures name the reason; they never throw. */
export function parseTaskFile(content: string): ParseResult {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (text.includes('\u0000')) return { ok: false, reason: 'the file contains a NUL character' };
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') return { ok: false, reason: 'no front matter: the file does not start with ---' };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return { ok: false, reason: 'front matter is not closed with ---' };
  const front = parseFrontMatter(lines.slice(1, end));
  if (!front.ok) return front;

  const mappings: string[] = [];
  const { intro, sections } = splitSections(lines.slice(end + 1));

  // The `# NNN - Title` heading repeats the front matter; it is used only when the front matter has no title.
  const h1Index = intro.findIndex((line) => /^#\s+/.test(line));
  const h1 = h1Index === -1 ? undefined : intro[h1Index]!.replace(/^#\s+/, '').trim();
  const bodyIntro = h1Index === -1 ? intro : intro.filter((_, index) => index !== h1Index);
  let title = unquote(front.fields.get('title') ?? '');
  if (title === '' && h1 !== undefined) {
    title = h1;
    mappings.push('title missing in front matter -> taken from the # heading');
  }
  if (title === '') return { ok: false, reason: 'no title: front matter has no title and the file has no # heading' };

  const { status, mapping: statusMapping } = mapStatus(front.fields.get('status'));
  const { role, mapping: roleMapping } = mapRole(front.fields.get('role'));
  const { priority, mapping: priorityMapping } = mapPriority(front.fields.get('priority'));
  for (const mapping of [statusMapping, roleMapping, priorityMapping]) if (mapping !== undefined) mappings.push(mapping);

  const criteria = sections.filter((section) => isSection(section, /^acceptance criteria\b/));
  const handoffs = sections.filter((section) => isSection(section, /^handoff\b/));
  const rest = sections.filter((section) => !criteria.includes(section) && !handoffs.includes(section));

  const description = [trimBlock(bodyIntro), ...rest.map((section) => `## ${section.heading}\n${trimBlock(section.lines)}`)]
    .filter((block) => block.trim() !== '')
    .join('\n\n')
    .trim();
  const acceptanceCriteria = criteria.map((section) => trimBlock(section.lines)).join('\n\n').trim();

  let handoff: ParsedHandoff | undefined;
  if (handoffs.length === 0) {
    mappings.push('no ## Handoff section: no handoff stored');
  } else {
    handoff = parseHandoff(handoffs.flatMap((section) => section.lines), mappings);
    if (handoff === undefined) mappings.push('## Handoff section is empty: no handoff stored');
  }

  return { ok: true, task: { title, role, status, priority, description, acceptanceCriteria, handoff, mappings } };
}
