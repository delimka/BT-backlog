import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { StartSettings } from '../config';
import { SettingsController } from './settings.controller';
import { CONFIG_FILE, SettingsService, START_SETTINGS } from './settings.service';

@Global()
@Module({})
export class SettingsModule {
  static forRoot(start: StartSettings, configFile: string): DynamicModule {
    return {
      module: SettingsModule,
      controllers: [SettingsController],
      providers: [{ provide: START_SETTINGS, useValue: start }, { provide: CONFIG_FILE, useValue: configFile }, SettingsService],
      exports: [SettingsService],
    };
  }
}
