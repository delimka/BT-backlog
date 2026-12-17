import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import type { SettingView } from './settings.repository';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  /** Every setting with its value, default, unit and source. Secrets carry only whether they are set. */
  @Get()
  list(): Promise<SettingView[]> {
    return this.settings.list();
  }

  /**
   * Saves run-time settings, `{ "values": { "pollIntervalMs": 1000, "agentProfile": null } }`; null goes back to
   * the start value. 400 names the first setting that is invalid or read only at start; nothing is saved then.
   */
  @Patch()
  save(@Body() body: unknown): Promise<SettingView[]> {
    return this.settings.save(body);
  }
}
