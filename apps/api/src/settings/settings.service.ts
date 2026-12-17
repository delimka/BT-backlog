import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { RunSettings, StartSettings } from '../config';
import { KYSELY } from '../database/database.module';
import type { Database } from '../database/schema';
import { listSettings, readRunSettings, saveSettings, type SettingView } from './settings.repository';

export const START_SETTINGS = Symbol('START_SETTINGS');

/** The settings in effect: the start settings from the environment, with run-time changes from the database. */
@Injectable()
export class SettingsService {
  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(START_SETTINGS) readonly start: StartSettings,
  ) {}

  /** Read from the database on every call, so a change applies at the next use without a restart. */
  runSettings(): Promise<RunSettings> {
    return readRunSettings(this.db, this.start);
  }

  list(): Promise<SettingView[]> {
    return listSettings(this.db, this.start);
  }

  async save(input: unknown): Promise<SettingView[]> {
    await saveSettings(this.db, input);
    return this.list();
  }
}
