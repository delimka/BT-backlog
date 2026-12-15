import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ApprovalsModule } from './approvals/approvals.module';
import { InputErrorFilter } from './common/input-error.filter';
import type { ApiConfig } from './config';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { ProjectsModule } from './projects/projects.module';
import { TasksModule } from './tasks/tasks.module';

export interface AppOptions {
  /** Pino log level; tests pass `silent`. */
  logLevel: string;
}

@Module({})
export class AppModule {
  static forRoot(config: ApiConfig, options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({ pinoHttp: { level: options.logLevel } }),
        DatabaseModule.forRoot(config.database),
        HealthModule,
        ProjectsModule,
        TasksModule,
        ApprovalsModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: InputErrorFilter }],
    };
  }
}
