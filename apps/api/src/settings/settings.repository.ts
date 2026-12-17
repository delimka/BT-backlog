import { sql, type Kysely } from 'kysely';
import { DECIDED_BY_OWNER } from '../approvals/approvals.repository';
import { InputError, readFields } from '../common/input';
import {
  checkSettingValue,
  isSettingKey,
  runSettingsOf,
  SETTING_KEYS,
  settingSpec,
  SettingValueError,
  type RunSettings,
  type RuntimeSettingKey,
  type SettingKey,
  type SettingSource,
  type Settings,
  type StartSettings,
} from '../config';
import type { Database } from '../database/schema';

/** Changes are attributed to the owner: the app has one user and no login, as approval decisions are. */
export const CHANGED_BY_OWNER = DECIDED_BY_OWNER;

/** A setting as the settings page shows it. Secrets carry no value, only whether they are set. */
export interface SettingView {
  key: SettingKey;
  label: string;
  unit: string;
  group: string;
  scope: 'restart' | 'runtime';
  kind: string;
  env: string;
  min: number | null;
  max: number | null;
  choices: readonly string[] | null;
  secret: boolean;
  /** Whether a value is set; for secrets this is all that is shown. */
  isSet: boolean;
  value: string | number | null;
  default: string | number | null;
  source: SettingSource;
  /** The last change made in the app, also a reset to the start value. */
  changedAt: Date | null;
  changedBy: string | null;
}

interface Stored {
  key: string;
  value: unknown;
}

/** Stored values that still fit their setting; a value that no longer does (bounds changed) is ignored. */
async function storedValues(db: Kysely<Database>): Promise<Partial<Record<RuntimeSettingKey, unknown>>> {
  const rows: Stored[] = await db.selectFrom('settings').select(['key', 'value']).execute();
  const values: Partial<Record<RuntimeSettingKey, unknown>> = {};
  for (const row of rows) {
    if (!isSettingKey(row.key) || settingSpec(row.key).scope !== 'runtime') continue;
    try {
      values[row.key as RuntimeSettingKey] = checkSettingValue(row.key, row.value);
    } catch {
      // Ignored: the start value applies until the setting is saved again.
    }
  }
  return values;
}

/** The run-time settings in effect now: stored values over the start values. Read on every use. */
export async function readRunSettings(db: Kysely<Database>, start: StartSettings): Promise<RunSettings> {
  return { ...runSettingsOf(start.values), ...(await storedValues(db)) } as RunSettings;
}

export async function listSettings(db: Kysely<Database>, start: StartSettings): Promise<SettingView[]> {
  const stored = await storedValues(db);
  const changes = await db.selectFrom('settingChanges').select(['key', 'changedAt', 'changedBy'])
    .distinctOn('key').orderBy('key').orderBy('changedAt', 'desc').orderBy('id', 'desc').execute();
  const lastChange = new Map(changes.map((change) => [change.key, change]));
  return SETTING_KEYS.map((key) => {
    const spec = settingSpec(key);
    const fromDatabase = Object.hasOwn(stored, key);
    const value = (fromDatabase ? stored[key as RuntimeSettingKey] : start.values[key]) as Settings[SettingKey];
    const secret = spec.secret === true;
    const change = lastChange.get(key);
    return {
      key,
      label: spec.label,
      unit: spec.unit,
      group: spec.group,
      scope: spec.scope,
      kind: spec.kind,
      env: spec.env,
      min: spec.kind === 'integer' ? spec.min : null,
      max: spec.kind === 'integer' ? spec.max : null,
      choices: spec.kind === 'choice' ? spec.choices : null,
      secret,
      isSet: value !== null && value !== '',
      value: secret ? null : value,
      default: secret ? null : spec.default,
      source: fromDatabase ? 'database' : start.sources[key],
      changedAt: change?.changedAt ?? null,
      changedBy: change?.changedBy ?? null,
    };
  });
}

/**
 * Saves run-time settings from `{ values: { key: value } }`; null resets a setting to its start value. Every
 * value is checked before any is saved, and each change is recorded with its old and new value, who and when.
 */
export async function saveSettings(db: Kysely<Database>, input: unknown, changedBy: string = CHANGED_BY_OWNER): Promise<void> {
  const body = readFields(input, 'body', ['values']);
  const values = readFields(body['values'] ?? {}, 'values', SETTING_KEYS);
  const checked = new Map<RuntimeSettingKey, unknown>();
  for (const [key, value] of Object.entries(values)) {
    const spec = settingSpec(key as SettingKey);
    if (spec.scope !== 'runtime') {
      throw new InputError(key, `${spec.label} is read at start: set ${spec.env} in .env and restart the API`);
    }
    try {
      checked.set(key as RuntimeSettingKey, value === null ? null : checkSettingValue(key as SettingKey, value, typeof value === 'string'));
    } catch (error) {
      if (error instanceof SettingValueError) throw new InputError(key, error.message);
      throw error;
    }
  }
  await db.transaction().execute(async (trx) => {
    for (const [key, value] of [...checked].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
      const old = await trx.selectFrom('settings').select(sql<string>`value::text`.as('value')).where('key', '=', key).forUpdate().executeTakeFirst();
      const next = value === null ? null : JSON.stringify(value);
      if ((old?.value ?? null) === next) continue;
      if (next === null) {
        await trx.deleteFrom('settings').where('key', '=', key).execute();
      } else {
        await trx.insertInto('settings').values({ key, value: next, changedBy })
          .onConflict((conflict) => conflict.column('key').doUpdateSet({ value: next, changedBy, changedAt: sql<Date>`now()` })).execute();
      }
      await trx.insertInto('settingChanges').values({ key, oldValue: old?.value ?? null, newValue: next, changedBy }).execute();
    }
  });
}
