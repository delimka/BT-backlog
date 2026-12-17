import type { Kysely } from 'kysely';
import { readStartSettings, type StartSettings } from '../../src/config';
import type { Database } from '../../src/database/schema';
import { SettingsService } from '../../src/settings/settings.service';

/** Only the database variables come from the developer's environment; everything else is a default or `env`. */
const DATABASE_VARIABLES = ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB', 'POSTGRES_PORT'];

export function testStartSettings(env: Record<string, string> = {}): StartSettings {
  const database = Object.fromEntries(DATABASE_VARIABLES.map((name) => [name, process.env[name]]));
  return readStartSettings({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test', ...database, ...env });
}

export function testSettings(db: Kysely<Database>, env: Record<string, string> = {}): SettingsService {
  return new SettingsService(db, testStartSettings(env));
}
