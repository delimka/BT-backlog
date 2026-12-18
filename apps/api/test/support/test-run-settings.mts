// The automated tests' one configuration module (task 016): every tunable value of the test runs, as an environment
// variable with its default and bounds. Both vitest configurations (API and scripts), the API test database helper
// (through vitest's `provide`) and the browser tests' API fixture read their values here; no other test file names
// these variables or repeats their defaults. The app's own settings are not here: they stay in backlog.config.json.
// docs/settings.md lists them.

const SECOND = 1000;
const MINUTE = 60 * SECOND;

interface TestIntegerSpec {
  env: string;
  /** `null`: not set, the test runner's own default applies. */
  default: number | null;
  min: number;
  max: number;
  unit: string;
}

export const TEST_SETTINGS = {
  /**
   * How long a test file waits for the database to answer `SELECT 1` on the admin connection before it fails. A
   * database that was just started reports healthy before it answers every connection in time.
   */
  databaseReadyTimeoutMs: { env: 'BT_TEST_DB_READY_TIMEOUT_MS', default: 30 * SECOND, min: 0, max: 10 * MINUTE, unit: 'ms' },
  /** Pause between two readiness attempts. */
  databaseReadyIntervalMs: { env: 'BT_TEST_DB_READY_INTERVAL_MS', default: 500, min: 10, max: MINUTE, unit: 'ms' },
  /**
   * Connect and query timeout of every test database connection (admin, pool, the API under test and the browser
   * tests' API). Many test files start at once against one database, so a single connection can wait longer than the
   * app's own `api.databaseTimeoutMs`, which stays unchanged.
   */
  databaseTimeoutMs: { env: 'BT_TEST_DB_TIMEOUT_MS', default: 15 * SECOND, min: 100, max: 10 * MINUTE, unit: 'ms' },
  /** Time limit of one API test. */
  apiTestTimeoutMs: { env: 'BT_TEST_API_TIMEOUT_MS', default: 15 * SECOND, min: SECOND, max: 30 * MINUTE, unit: 'ms' },
  /** Time limit of one API test hook; `beforeAll` waits for the database, creates and migrates one. */
  apiHookTimeoutMs: { env: 'BT_TEST_API_HOOK_TIMEOUT_MS', default: 2 * MINUTE, min: SECOND, max: 30 * MINUTE, unit: 'ms' },
  /** API test files run at the same time (vitest `maxWorkers`); empty: vitest's default, from the number of CPU cores. */
  apiMaxWorkers: { env: 'BT_TEST_API_MAX_WORKERS', default: null, min: 1, max: 64, unit: 'files' },
  /** Time limit of one script test and of its hooks; a backup and restore runs Docker commands. */
  scriptsTestTimeoutMs: { env: 'BT_TEST_SCRIPTS_TIMEOUT_MS', default: 2 * MINUTE, min: SECOND, max: 30 * MINUTE, unit: 'ms' },
} as const satisfies Record<string, TestIntegerSpec>;

export type TestSettingKey = keyof typeof TEST_SETTINGS;
export interface TestSettings {
  databaseReadyTimeoutMs: number;
  databaseReadyIntervalMs: number;
  databaseTimeoutMs: number;
  apiTestTimeoutMs: number;
  apiHookTimeoutMs: number;
  apiMaxWorkers: number | null;
  scriptsTestTimeoutMs: number;
}

/** Reads every test setting; an invalid value stops the test run and names its variable (the value is not printed). */
export function readTestSettings(env: Record<string, string | undefined> = process.env): TestSettings {
  const values: Record<string, number | null> = {};
  const invalid: string[] = [];
  for (const [key, spec] of Object.entries(TEST_SETTINGS) as [TestSettingKey, TestIntegerSpec][]) {
    const text = env[spec.env]?.trim();
    if (text === undefined || text === '') {
      values[key] = spec.default;
      continue;
    }
    const value = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < spec.min || value > spec.max) {
      invalid.push(`${spec.env} must be a whole number of ${spec.unit} from ${spec.min} to ${spec.max}`);
      continue;
    }
    values[key] = value;
  }
  if (invalid.length > 0) throw new Error(`Invalid test settings (see docs/settings.md): ${invalid.join('; ')}`);
  return values as unknown as TestSettings;
}
