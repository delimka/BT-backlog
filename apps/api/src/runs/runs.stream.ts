import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Response } from 'express';
import type { Kysely } from 'kysely';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { KYSELY } from '../database/database.module';
import type { Database } from '../database/schema';
import { SettingsService } from '../settings/settings.service';
import { getRun, listRunEventsAfter } from './runs.repository';

/**
 * Readers hold no database connection between polls and never own or stop a runtime process. A connection uses
 * the live view settings in effect when it opens; the browser reconnects at the end of its lifetime, so a changed
 * setting applies within one lifetime.
 */
@Injectable()
export class RunsStream implements OnModuleDestroy {
  private readonly sessions = new Set<AbortController>();
  private readonly logger = new Logger(RunsStream.name);

  constructor(
    @Inject(KYSELY) private readonly db: Kysely<Database>,
    @Inject(SettingsService) private readonly config: SettingsService,
  ) {}

  onModuleDestroy(): void {
    for (const session of this.sessions) session.abort();
  }

  async follow(runId: string, after: number, response: Response): Promise<void> {
    const settings = await this.config.runSettings();
    const session = new AbortController();
    this.sessions.add(session);
    const close = () => session.abort();
    response.once('close', close);
    const lifetime = setTimeout(close, settings.streamLifetimeMs);
    const { signal } = session;
    const send = async (frame: string) => {
      signal.throwIfAborted();
      if (!response.write(frame)) await once(response, 'drain', { signal });
    };
    response.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    let cursor = after;
    let heartbeat = Date.now();
    try {
      await send(`retry: ${settings.streamRetryMs}\n\n`);
      while (!signal.aborted) {
        // Read status first: if it is terminal, all of its events were committed before the following read.
        const run = await getRun(this.db, runId);
        if (run === undefined) throw new Error('The run no longer exists');
        for (;;) {
          const events = await listRunEventsAfter(this.db, runId, cursor, settings.eventsPageSize);
          for (const event of events) {
            await send(`id: ${event.sequence}\nevent: run-event\ndata: ${JSON.stringify(event)}\n\n`);
            cursor = event.sequence;
          }
          if (events.length < settings.eventsPageSize) break;
        }
        if (run.status !== 'running') {
          await send(`event: run-state\ndata: ${JSON.stringify(run)}\n\n`);
          break;
        }
        if (Date.now() - heartbeat >= settings.streamHeartbeatMs) {
          await send(': keep-alive\n\n');
          heartbeat = Date.now();
        }
        await delay(settings.streamPollMs, undefined, { signal });
      }
    } catch (error) {
      if (!signal.aborted) {
        this.logger.error(`Run ${runId} stream: ${error instanceof Error ? error.message : String(error)}`);
        // No id: reconnect must retry from the last successfully delivered event.
        response.write('event: stream-error\ndata: "Live updates interrupted; reconnecting."\n\n');
      }
    } finally {
      clearTimeout(lifetime);
      response.off('close', close);
      this.sessions.delete(session);
      if (!response.destroyed) response.end();
    }
  }
}
