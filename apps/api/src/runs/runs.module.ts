import { Module, type DynamicModule } from '@nestjs/common';
import type { RunsConfig } from '../config';
import { RunsController } from './runs.controller';
import { RUNS_CONFIG, RunsWorker } from './runs.worker';

@Module({})
export class RunsModule {
  static forRoot(runs: RunsConfig): DynamicModule {
    return {
      module: RunsModule,
      controllers: [RunsController],
      providers: [{ provide: RUNS_CONFIG, useValue: runs }, RunsWorker],
    };
  }
}
