import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { StartSettings } from '../config';
import { SettingsController } from './settings.controller';
import { SettingsService, START_SETTINGS } from './settings.service';

@Global()
@Module({})
export class SettingsModule {
  static forRoot(start: StartSettings): DynamicModule {
    return {
      module: SettingsModule,
      controllers: [SettingsController],
      providers: [{ provide: START_SETTINGS, useValue: start }, SettingsService],
      exports: [SettingsService],
    };
  }
}
