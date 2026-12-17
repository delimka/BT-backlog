import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Kysely } from 'kysely';
import { API_SECTION, CONFIG_FILE_NAME, readStartSettings, type StartSettings } from '../../src/config';
import type { Database } from '../../src/database/schema';
import { SettingsService } from '../../src/settings/settings.service';

/** Only the database variables come from the developer's environment; everything else is a default or `values`. */
const DATABASE_VARIABLES = ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'POSTGRES_PORT'];

/** Values of the configuration file's `api` section for a test, as JSON values (`{ runTimeoutSeconds: 60 }`). */
export type TestFileValues = Record<string, unknown>;

export function testDatabaseEnv(): Record<string, string | undefined> {
  // Unset variables are left out, so the placeholders below apply when `.env` was not loaded (tests without a database).
  const database = Object.fromEntries(DATABASE_VARIABLES.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  return { POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test', ...database };
}

export function testStartSettings(values: TestFileValues = {}): StartSettings {
  return readStartSettings(testDatabaseEnv(), { [API_SECTION]: values });
}

const PREFIX = 'backlog-config-';

/** A configuration file in its own temporary folder, so tests never read or write the developer's own file. */
export interface TestConfigFile {
  path: string;
  /** Replaces the file's text, as a person editing it does. */
  write(root: unknown): void;
  remove(): void;
}

export function createTestConfigFile(values: TestFileValues = {}): TestConfigFile {
  const folder = mkdtempSync(join(tmpdir(), PREFIX));
  const path = join(folder, CONFIG_FILE_NAME);
  const write = (root: unknown) => writeFileSync(path, typeof root === 'string' ? root : `${JSON.stringify(root, null, 2)}\n`);
  write({ [API_SECTION]: values });
  return {
    path,
    write,
    remove() {
      if (dirname(folder) !== resolve(tmpdir()) || !basename(folder).startsWith(PREFIX)) {
        throw new Error('Refusing to remove a folder outside the test configuration folder');
      }
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/**
 * The settings service over `file` (a `createTestConfigFile` path). Without one it reads a file that does not
 * exist, so every setting is its default and nothing is left behind.
 */
export function testSettings(db: Kysely<Database>, file?: string): SettingsService {
  const path = file ?? join(tmpdir(), `${PREFIX}none-${process.pid}`, CONFIG_FILE_NAME);
  return new SettingsService(db, testStartSettings(), path);
}
