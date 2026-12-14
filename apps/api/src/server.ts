import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule, type AppOptions } from './app.module';
import { LISTEN_HOST, type ApiConfig } from './config';

const DEFAULT_OPTIONS: AppOptions = { logLevel: 'info' };

export async function createApp(config: ApiConfig, options: AppOptions = DEFAULT_OPTIONS): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forRoot(config, options), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  return app;
}

/** Creates the application and listens on the loopback interface only. */
export async function startServer(config: ApiConfig, options: AppOptions = DEFAULT_OPTIONS): Promise<INestApplication> {
  const app = await createApp(config, options);
  await app.listen(config.port, LISTEN_HOST);
  return app;
}
