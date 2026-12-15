import { randomUUID } from 'node:crypto';
import type { SpawnOptions } from 'node:child_process';
import { join } from 'node:path';
import type { RunsConfig } from '../config';
import type { Handoff, Task } from '../database/schema';
import type { Provider } from '../database/vocabulary';

/**
 * Where a run's files live in the project repository. The runtime keeps its runs in `docs/.agent-runs/`, which its
 * `--init` adds to `.gitignore` together with `docs/HANDOFF.md`; the API writes only inside that ignored folder.
 */
export const HANDOFF_FILE = join('docs', 'HANDOFF.md');
export const RUNS_FOLDER = join('docs', '.agent-runs');
const BACKLOG_FOLDER = 'backlog';

export interface RunPaths {
  /** The runtime's `--run-id`: the run folder's name. */
  runId: string;
  runDirectory: string;
  eventsFile: string;
  /** The runtime's own stdout and stderr. */
  logFile: string;
  taskFile: string;
  /** The task file relative to the repository, as the runtime's `--task` takes it. */
  taskFileArgument: string;
}

export function newRunPaths(repository: string, taskId: string, runId = `backlog-${randomUUID().replaceAll('-', '')}`): RunPaths {
  const backlog = join(repository, RUNS_FOLDER, BACKLOG_FOLDER);
  const taskFileArgument = join(RUNS_FOLDER, BACKLOG_FOLDER, `task-${taskId}.md`).replaceAll('\\', '/');
  return {
    runId,
    runDirectory: join(repository, RUNS_FOLDER, runId),
    eventsFile: join(repository, RUNS_FOLDER, runId, 'events.jsonl'),
    logFile: join(backlog, `${runId}.log`),
    taskFile: join(repository, taskFileArgument),
    taskFileArgument,
  };
}

const HANDOFF_LABELS: [keyof Handoff, string][] = [
  ['done', 'Done'],
  ['inProgress', 'In progress'],
  ['nextSteps', 'Next steps'],
  ['howToVerify', 'How to verify'],
  ['openQuestions', 'Open questions / blockers'],
];

/** One line per value: a handoff list item cannot hold a line break. */
const flat = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').trim();

/**
 * The task as the runtime reads it: front matter with unquoted `status` and `provider` (the runtime updates
 * both), then the task text and its handoff. The database stays the source; this file is written for each run.
 */
export function taskFileText(task: Task, provider: Provider, handoff: Handoff | undefined): string {
  const parts = ['---', 'status: in_progress', `provider: ${provider}`, '---', '', `# ${flat(task.title)}`, ''];
  if (task.description.trim() !== '') parts.push(task.description.trim(), '');
  if (task.acceptanceCriteria.trim() !== '') parts.push('## Acceptance criteria', '', task.acceptanceCriteria.trim(), '');
  parts.push('## Handoff', '');
  for (const [field, label] of HANDOFF_LABELS) {
    parts.push(`- **${label}:** ${handoff === undefined ? '' : flat(String(handoff[field]))}`.trimEnd());
  }
  return parts.join('\n') + '\n';
}

/** Variables the API itself uses. The agent's environment must not carry the database password. */
const PRIVATE_VARIABLES = /^(POSTGRES_|BT_|API_PORT$)/i;

export function runtimeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !PRIVATE_VARIABLES.test(name)));
}

export interface RuntimeLaunch {
  command: string;
  args: string[];
  options: SpawnOptions;
}

/**
 * The runtime's command line (its `references/runner.md`): Node runs its TypeScript entry point directly. The
 * process is hidden (no console window on Windows) and detached, so it outlives an API restart; the worker then
 * resumes reading its events. Output goes to the log file descriptor.
 */
export function runtimeLaunch(
  runs: RunsConfig & { runtimeEntry: string },
  repository: string,
  paths: RunPaths,
  provider: Provider,
  logDescriptor: number,
  env: NodeJS.ProcessEnv = process.env,
): RuntimeLaunch {
  const args = [
    runs.runtimeEntry,
    '--workspace',
    repository,
    '--task',
    paths.taskFileArgument,
    '--start',
    provider,
    '--run-id',
    paths.runId,
    '--timeout',
    String(runs.timeoutSeconds),
  ];
  if (runs.profile !== null) args.push('--profile', runs.profile);
  return {
    command: process.execPath,
    args,
    options: {
      cwd: repository,
      env: runtimeEnvironment(env),
      stdio: ['ignore', logDescriptor, logDescriptor],
      detached: true,
      windowsHide: true,
    },
  };
}
