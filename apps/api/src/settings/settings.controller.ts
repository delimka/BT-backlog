import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import type { SettingsList } from './settings.repository';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  /**
   * The configuration file (path, whether it exists, its problem while invalid) and every setting with its value,
   * default, unit and source. Secrets carry only whether they are set.
   */
  @Get()
  list(): Promise<SettingsList> {
    return this.settings.list();
  }

  /**
   * Saves run-time settings into the configuration file, `{ "values": { "pollIntervalMs": 1000, "agentProfile": null } }`;
   * null goes back to the default. 400 names the first setting that is invalid or read only at start; 409 when the
   * file itself is invalid. Nothing is saved then.
   */
  @Patch()
  save(@Body() body: unknown): Promise<SettingsList> {
    return this.settings.save(body);
  }
}
