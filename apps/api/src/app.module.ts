import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { ApiConfig } from './config';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';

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
      ],
    };
  }
}
