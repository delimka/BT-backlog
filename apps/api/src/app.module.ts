import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ApprovalsModule } from './approvals/approvals.module';
import { InputErrorFilter } from './common/input-error.filter';
import type { ApiConfig } from './config';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { HelperModule } from './helper/helper.module';
import { ProjectsModule } from './projects/projects.module';
import { RunsModule } from './runs/runs.module';
import { SettingsModule } from './settings/settings.module';
import { TasksModule } from './tasks/tasks.module';

export interface AppOptions {
  /** Overrides the configured log level; tests pass `silent`. */
  logLevel?: string;
}

@Module({})
export class AppModule {
  static forRoot(config: ApiConfig, options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({ pinoHttp: { level: options.logLevel ?? config.logLevel } }),
        DatabaseModule.forRoot(config.database),
        SettingsModule.forRoot(config.settings, config.configFile),
        HealthModule,
        ProjectsModule,
        TasksModule,
        ApprovalsModule,
        RunsModule.forRoot({ runtimeEntry: config.runtimeEntry }),
        HelperModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: InputErrorFilter }],
    };
  }
}
