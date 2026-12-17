import { readFileSync, statSync } from 'node:fs';
import { InputError } from '../common/input';
import {
  API_SECTION,
  ConfigError,
  crossSettingProblems,
  DEFAULT_RUN_SETTINGS,
  fileSettings,
  readConfigFile,
  RUNTIME_SETTING_KEYS,
  SETTING_KEYS,
  type RunSettings,
  type RuntimeSettingKey,
  type Settings,
  type StartSettings,
} from '../config';
import { writeFileAtomic } from '../runs/run-task-file';

/** The file's settings as last read. `error` is set while the file is invalid; the last valid values stay in effect. */
export interface FileState {
  values: Partial<Settings>;
  error: string | null;
  exists: boolean;
}

/** One setting changed by a write: its value in the file before and after (null: not set, the default applies). */
export interface FileChange {
  key: RuntimeSettingKey;
  oldValue: unknown;
  newValue: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const MISSING = 'missing';

/**
 * The configuration file while the API runs (task 012). It is read again whenever its time or size changes, so a
 * hand edit and a write from the settings page both apply at the next use, without a restart. A file that became
 * invalid keeps the last valid values in effect and reports the problem; the next start would stop on it.
 */
export class SettingsFile {
  private stamp: string | undefined;
  private values: Partial<Settings>;
  private error: string | null = null;
  private exists = false;

  constructor(
    readonly path: string,
    start: StartSettings,
    private readonly warn: (message: string) => void = () => undefined,
  ) {
    this.values = Object.fromEntries(SETTING_KEYS.filter((key) => start.sources[key] === 'file').map((key) => [key, start.values[key]]));
  }

  private currentStamp(): string {
    try {
      const stats = statSync(this.path);
      return `${stats.mtimeMs}:${stats.size}`;
    } catch {
      return MISSING;
    }
  }

  /** The file's values now. Cheap when the file has not changed: one `stat`. */
  state(): FileState {
    const stamp = this.currentStamp();
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      this.exists = stamp !== MISSING;
      try {
        const { values, problems } = fileSettings(readConfigFile(this.path));
        if (problems.length > 0) throw new ConfigError(problems.join('; '));
        this.values = values;
        this.error = null;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message !== this.error) this.warn(`${this.path} is invalid; the last valid settings stay in effect: ${message}`);
        this.error = message;
      }
    }
    return { values: this.values, error: this.error, exists: this.exists };
  }

  /** The run-time settings in effect: the file's values over the defaults. */
  runSettings(): RunSettings {
    const { values } = this.state();
    const set = RUNTIME_SETTING_KEYS.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]]);
    return { ...DEFAULT_RUN_SETTINGS, ...Object.fromEntries(set) } as RunSettings;
  }

  /** The file's text now; null when it does not exist. */
  private text(): string | null {
    try {
      return readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new ConfigError(`${this.path} cannot be read: ${(error as Error).message}`);
    }
  }

  /**
   * Writes checked run-time values into the file (null: back to the default) and returns what changed. The rest of
   * the file is kept as it is, `about` notes included. `beforeWrite` runs before the file is replaced; if it throws,
   * the file is not written. A file that is invalid now is not written: the problem would stay hidden in it. Values
   * that break a rule between settings (`crossSettingProblems`) are refused, naming the setting. A file edited by
   * hand while the save ran is not overwritten: the save fails and the owner saves again.
   */
  async write(changes: ReadonlyMap<RuntimeSettingKey, unknown>, beforeWrite: (changed: FileChange[]) => Promise<void>): Promise<FileChange[]> {
    const before = this.text();
    const root = readConfigFile(this.path);
    const { values, problems } = fileSettings(root);
    if (problems.length > 0) throw new ConfigError(`Fix ${this.path} first: ${problems.join('; ')}`);
    const section = isObject(root[API_SECTION]) ? root[API_SECTION] : {};
    const changed: FileChange[] = [];
    for (const [key, value] of changes) {
      const oldValue = values[key] ?? null;
      if (JSON.stringify(oldValue) === JSON.stringify(value)) continue;
      const entry = section[key];
      if (isObject(entry) && Object.hasOwn(entry, 'value')) entry['value'] = value;
      else if (value === null) delete section[key];
      else section[key] = value;
      changed.push({ key, oldValue, newValue: value });
    }
    if (changed.length === 0) return changed;
    root[API_SECTION] = section;
    // The rule names one setting; when this save changed another one (turned the permission off), name that one.
    const broken = crossSettingProblems(fileSettings(root).values)[0];
    if (broken !== undefined) throw new InputError(changes.has(broken.key as RuntimeSettingKey) ? broken.key : changed[0]!.key, broken.message);
    await beforeWrite(changed);
    if (this.text() !== before) throw new ConfigError(`${this.path} was changed while the setting was saved; nothing was saved, so save it again`);
    writeFileAtomic(this.path, `${JSON.stringify(root, null, 2)}\n`);
    this.stamp = undefined;
    return changed;
  }
}

