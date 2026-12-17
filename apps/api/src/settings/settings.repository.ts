import type { Kysely } from 'kysely';
import { DECIDED_BY_OWNER } from '../approvals/approvals.repository';
import { InputError, readFields } from '../common/input';
import {
  CONFIG_FILE_NAME,
  checkSettingValue,
  SETTING_KEYS,
  settingPlace,
  settingSpec,
  SettingValueError,
  type RuntimeSettingKey,
  type SettingKey,
  type SettingSource,
  type Settings,
  type StartSettings,
} from '../config';
import type { Database } from '../database/schema';
import type { SettingsFile } from './settings-file';

/** Changes are attributed to the owner: the app has one user and no login, as approval decisions are. */
export const CHANGED_BY_OWNER = DECIDED_BY_OWNER;

type Value = string | number | boolean | null;

/** What decides the usage threshold while the app's setting is empty (owner decision 2026-12-17). */
export interface ThresholdFallback {
  /** The agent profile's `quota_threshold` in percent; null when the runtime's own default applies. */
  value: number | null;
  from: 'profile' | 'runtime';
  /** The agent profile could not be read; a run start would fail the same way. */
  error: string | null;
}

/** A setting as the settings page shows it. Secrets carry no value, only whether they are set. */
export interface SettingView {
  key: SettingKey;
  label: string;
  unit: string;
  group: string;
  scope: 'restart' | 'runtime';
  kind: string;
  /** The environment variable, for the values that stay in `.env`; null for the file's settings. */
  env: string | null;
  /** Where to change it: `api.pollIntervalMs` in the configuration file, or the variable. */
  place: string;
  min: number | null;
  max: number | null;
  choices: readonly string[] | null;
  secret: boolean;
  /** Whether a value is set; for secrets this is all that is shown. */
  isSet: boolean;
  value: Value;
  default: Value;
  source: SettingSource;
  /** A restart setting whose value in the file differs from the one in effect: it applies after a restart. */
  pending: { value: Value } | null;
  /** The last change made on the settings page, when the file still holds that value. */
  changedAt: Date | null;
  changedBy: string | null;
  /** Only for the usage threshold: what applies while it is not set. */
  fallback: ThresholdFallback | null;
}

export interface SettingsList {
  file: { path: string; exists: boolean; error: string | null };
  settings: SettingView[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function listSettings(
  db: Kysely<Database>,
  file: SettingsFile,
  start: StartSettings,
  fallback: (agentProfile: string | null) => ThresholdFallback,
): Promise<SettingsList> {
  const state = file.state();
  const changes = await db.selectFrom('settingChanges').select(['key', 'newValue', 'changedAt', 'changedBy'])
    .distinctOn('key').orderBy('key').orderBy('changedAt', 'desc').orderBy('id', 'desc').execute();
  const lastChange = new Map(changes.map((change) => [change.key, change]));
  const inEffect = (key: SettingKey): Value => {
    if (settingSpec(key).scope === 'restart') return start.values[key];
    return (Object.hasOwn(state.values, key) ? state.values[key] : settingSpec(key).default) as Value;
  };
  const settings = SETTING_KEYS.map((key): SettingView => {
    const spec = settingSpec(key);
    const inFile = Object.hasOwn(state.values, key);
    const fileValue = (inFile ? state.values[key] : spec.default) as Value;
    const value = inEffect(key);
    const source: SettingSource = spec.scope === 'runtime' ? (inFile ? 'file' : 'default') : start.sources[key];
    const secret = spec.secret === true;
    const change = lastChange.get(key);
    const changeShown = change !== undefined && same(change.newValue, inFile ? state.values[key] : null);
    return {
      key,
      label: spec.label,
      unit: spec.unit,
      group: spec.group,
      scope: spec.scope,
      kind: spec.kind,
      env: spec.env ?? null,
      place: settingPlace(key),
      min: spec.kind === 'integer' || spec.kind === 'optionalInteger' ? spec.min : null,
      max: spec.kind === 'integer' || spec.kind === 'optionalInteger' ? spec.max : null,
      choices: spec.kind === 'choice' ? spec.choices : null,
      secret,
      isSet: value !== null && value !== '',
      value: secret ? null : value,
      default: secret ? null : spec.default,
      source,
      pending: spec.scope === 'restart' && spec.env === undefined && !same(fileValue, value) ? { value: fileValue } : null,
      changedAt: changeShown ? change.changedAt : null,
      changedBy: changeShown ? change.changedBy : null,
      fallback: key === 'quotaThresholdPercent' ? fallback(inEffect('agentProfile') as string | null) : null,
    };
  });
  return { file: { path: file.path, exists: state.exists, error: state.error }, settings };
}

/** Checks `{ values: { key: value } }` for run-time settings; null goes back to the default. Names the first bad key. */
export function readSettingChanges(input: unknown): Map<RuntimeSettingKey, Settings[SettingKey] | null> {
  const body = readFields(input, 'body', ['values']);
  const values = readFields(body['values'] ?? {}, 'values', SETTING_KEYS);
  const checked = new Map<RuntimeSettingKey, Settings[SettingKey] | null>();
  for (const [key, value] of Object.entries(values)) {
    const spec = settingSpec(key as SettingKey);
    if (spec.scope !== 'runtime') {
      throw new InputError(key, spec.env === undefined
        ? `${spec.label} is read at start: change ${settingPlace(key as SettingKey)} in ${CONFIG_FILE_NAME} and restart the API`
        : `${spec.label} is read at start: set ${spec.env} in .env and restart the API`);
    }
    try {
      checked.set(key as RuntimeSettingKey, value === null ? null : checkSettingValue(key as SettingKey, value, typeof value === 'string'));
    } catch (error) {
      if (error instanceof SettingValueError) throw new InputError(key, error.message);
      throw error;
    }
  }
  return checked;
}

/**
 * Saves run-time settings into the configuration file. Every value is checked before any is written, and each
 * change is recorded with its old and new value, who and when; the record and the file change together.
 */
export async function saveSettings(db: Kysely<Database>, file: SettingsFile, input: unknown, changedBy: string = CHANGED_BY_OWNER): Promise<void> {
  const checked = readSettingChanges(input);
  if (checked.size === 0) return;
  await db.transaction().execute(async (trx) => {
    await file.write(checked, async (changed) => {
      await trx.insertInto('settingChanges').values(changed.map(({ key, oldValue, newValue }) => ({
        key,
        oldValue: oldValue === null ? null : JSON.stringify(oldValue),
        newValue: newValue === null ? null : JSON.stringify(newValue),
        changedBy,
      }))).execute();
    });
  });
}
