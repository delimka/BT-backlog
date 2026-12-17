import { sql, type Kysely } from 'kysely';
import { posix } from 'node:path';
import { InputError, readFields } from '../common/input';
import type { Database } from '../database/schema';

/** Defaults and validation bounds for the run worker, shared with the settings screen through the API. */
export const RUN_SETTINGS = {
  pollIntervalMs: { label: 'Event polling interval (ms)', value: 500, min: 100, max: 60_000 },
  scanIntervalMs: { label: 'Folder scan interval (ms)', value: 5000, min: 100, max: 300_000 },
  scanBatchSize: { label: 'Folders inspected per scan per project', value: 20, min: 1, max: 1000 },
  eventChunksPerPoll: { label: 'Event chunks read per run per poll', value: 4, min: 1, max: 100 },
  externalIdleMs: { label: 'External run inactivity grace (ms)', value: 15_000, min: 1000, max: 3_600_000 },
  launchGraceMs: { label: 'App run launch grace (ms)', value: 60_000, min: 1000, max: 3_600_000 },
  maxReadBytes: { label: 'Maximum event chunk size (bytes)', value: 1 << 20, min: 1024, max: 16 << 20 },
  logReadBytes: { label: 'Runtime log tail size (bytes)', value: 65_536, min: 1024, max: 1 << 20 },
  logLineLimit: { label: 'Runtime log message length', value: 500, min: 1, max: 20_000 },
  runsFolder: { label: 'Run folders path within a project', value: 'docs/.agent-runs' },
  eventsFile: { label: 'Events file name', value: 'events.jsonl' },
  lockFile: { label: 'Runner lock file name', value: 'runner.lock' },
  handoffFile: { label: 'Shared handoff path within a project', value: 'docs/HANDOFF.md' },
  backlogFolder: { label: 'App run files folder name', value: 'backlog' },
  taskFile: { label: 'Exported task file name', value: 'task.md' },
  logFile: { label: 'Runtime log file name', value: 'runtime.log' },
  defaultProfileName: { label: 'Profile label when no profile is supplied', value: 'runtime default' },
};
export type RunSettings = { [K in keyof typeof RUN_SETTINGS]: (typeof RUN_SETTINGS)[K]['value'] };
export const DEFAULT_RUN_SETTINGS: RunSettings = Object.fromEntries(
  Object.entries(RUN_SETTINGS).map(([key, spec]) => [key, spec.value]),
) as RunSettings;

export function validateRunSettings(body: unknown): Partial<RunSettings> {
  const fields = readFields(body, 'settings', Object.keys(RUN_SETTINGS));
  for (const [key, value] of Object.entries(fields)) {
    const spec = RUN_SETTINGS[key as keyof RunSettings];
    if ('min' in spec) {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < spec.min || value > spec.max) {
        throw new InputError(key, `${spec.label} must be a whole number between ${spec.min} and ${spec.max}`);
      }
    } else if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
      throw new InputError(key, `${spec.label} must not be empty`);
    } else if (key !== 'defaultProfileName') {
      const path = value.replaceAll('\\', '/');
      if (posix.isAbsolute(path) || path.includes(':') || path.split('/').includes('..') || posix.normalize(path) === '.' ||
          (!['runsFolder', 'handoffFile'].includes(key) && path.includes('/'))) {
        throw new InputError(key, `${spec.label} must stay within the project and use the indicated path or file name`);
      }
    }
  }
  return fields as Partial<RunSettings>;
}

export async function getRunSettings(db: Kysely<Database>): Promise<RunSettings> {
  const row = await db.selectFrom('runSettings').select(sql<string>`value::text`.as('value')).executeTakeFirst();
  return { ...DEFAULT_RUN_SETTINGS, ...(row === undefined ? {} : validateRunSettings(JSON.parse(row.value))) };
}

export async function saveRunSettings(db: Kysely<Database>, input: unknown): Promise<RunSettings> {
  const patch = validateRunSettings(input);
  // Merge in PostgreSQL so two settings saves cannot lose each other's changes.
  await sql`INSERT INTO run_settings (singleton, value) VALUES (true, ${JSON.stringify(patch)}::jsonb)
    ON CONFLICT (singleton) DO UPDATE SET value = run_settings.value || EXCLUDED.value`.execute(db);
  return getRunSettings(db);
}
