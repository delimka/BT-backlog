import type { Response } from 'express';
import type { Kysely } from 'kysely';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_RUN_SETTINGS } from '../../src/config';
import type { Database, Run } from '../../src/database/schema';
import * as repository from '../../src/runs/runs.repository';
import { RunsStream } from '../../src/runs/runs.stream';
import type { SettingsService } from '../../src/settings/settings.service';

afterEach(() => vi.restoreAllMocks());

it.each(['disconnect', 'shutdown'])('ends the polling task and removes listeners on %s', async (cause) => {
  const reads = vi.spyOn(repository, 'getRun').mockResolvedValue({ status: 'running' } as Run);
  vi.spyOn(repository, 'listRunEventsAfter').mockResolvedValue([]);
  const response = Object.assign(new EventEmitter(), {
    set: vi.fn(), flushHeaders: vi.fn(), write: vi.fn(() => true), end: vi.fn(), destroyed: false,
  });
  const settings = { runSettings: () => Promise.resolve(DEFAULT_RUN_SETTINGS) } as unknown as SettingsService;
  const service = new RunsStream({} as Kysely<Database>, settings);
  const following = service.follow('1', 0, response as unknown as Response);
  await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
  if (cause === 'disconnect') response.emit('close');
  else service.onModuleDestroy();
  await following; // A leaking polling task would never settle.
  expect(response.listenerCount('close')).toBe(0);
  expect(response.end).toHaveBeenCalledTimes(1);
  expect(reads).toHaveBeenCalledTimes(1);
});
