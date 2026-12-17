import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { ConfigError, type RunSettings, type StartSettings } from '../config';
import { KYSELY } from '../database/database.module';
import type { Database } from '../database/schema';
import { thresholdFallback } from '../runs/runtime-launch';
import { SettingsFile } from './settings-file';
import { listSettings, saveSettings, type SettingsList } from './settings.repository';

export const START_SETTINGS = Symbol('START_SETTINGS');
export const CONFIG_FILE = Symbol('CONFIG_FILE');

/**
 * The settings in effect: the start settings, with run-time settings read again from the configuration file
 * whenever it changes. Saves from the settings page go into the same file, one at a time.
 */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);
  readonly file: SettingsFile;
  private saving: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(START_SETTINGS) readonly start: StartSettings,
    @Inject(CONFIG_FILE) configFile: string,
  ) {
    this.file = new SettingsFile(configFile, start, (message) => this.logger.warn(message));
  }

  /** Read on every call (one `stat` while the file is unchanged), so a change applies at the next use. */
  runSettings(): Promise<RunSettings> {
    return Promise.resolve(this.file.runSettings());
  }

  list(): Promise<SettingsList> {
    return listSettings(this.db, this.file, this.start, thresholdFallback);
  }

  async save(input: unknown): Promise<SettingsList> {
    const save = this.saving.then(() => saveSettings(this.db, this.file, input));
    this.saving = save.catch(() => undefined);
    try {
      await save;
    } catch (error) {
      // The file itself is invalid, or was edited while saving: the owner fixes it or saves again (409); the page shows it.
      if (error instanceof ConfigError) throw new ConflictException(error.message);
      throw error;
    }
    return this.list();
  }
}
