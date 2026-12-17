import { DEFAULT_RUN_SETTINGS } from './run-settings';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/** The runtime's event schema this API reads (the runtime's `references/runner.md`, "Run events"). */
export const RUN_EVENTS_SCHEMA = 'bt-run-events/1';

/** One line of events.jsonl, ready to store. Lines are numbered from 1, like the runtime's `seq`. */
export interface ParsedEvent {
  sequence: number;
  schemaVersion: string;
  type: string;
  payload: Record<string, unknown>;
  eventTime: Date;
  readable: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses one line. A line that is not a JSON object, has another schema version, or has no type or time is kept
 * raw and marked unreadable, so the worker stores it and goes on.
 */
export function parseEventLine(line: string, sequence: number, receivedAt: Date): ParsedEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    value = undefined;
  }
  if (!isRecord(value)) {
    return { sequence, schemaVersion: 'unknown', type: 'unreadable', payload: { raw: line }, eventTime: receivedAt, readable: false };
  }
  const schema = typeof value['schema'] === 'string' && value['schema'].trim() !== '' ? value['schema'] : 'unknown';
  const type = typeof value['type'] === 'string' && value['type'].trim() !== '' ? value['type'] : '';
  const time = typeof value['time'] === 'string' ? new Date(value['time']) : new Date(Number.NaN);
  const readable = schema === RUN_EVENTS_SCHEMA && type !== '' && !Number.isNaN(time.getTime());
  return {
    sequence,
    schemaVersion: schema,
    type: readable ? type : 'unreadable',
    payload: value,
    eventTime: readable ? time : receivedAt,
    readable,
  };
}

export interface EventsChunk {
  /** Complete lines after `offset`, without their line endings. */
  lines: string[];
  /** Offset just after the last complete line; a partial last line is read again next time. */
  nextOffset: number;
}

/** At most this many bytes per read, so one large file cannot hold the worker for long. */
export const MAX_READ_BYTES = DEFAULT_RUN_SETTINGS.maxReadBytes;

/** Reads complete lines written after `offset`. A missing file reads as no lines (the runtime has not started). */
export function readEventLines(path: string, offset: number, maxReadBytes = DEFAULT_RUN_SETTINGS.maxReadBytes): EventsChunk {
  let descriptor: number;
  try {
    descriptor = openSync(path, 'r');
  } catch {
    return { lines: [], nextOffset: offset };
  }
  try {
    const size = fstatSync(descriptor).size;
    if (size <= offset) return { lines: [], nextOffset: offset };
    const buffer = Buffer.alloc(Math.min(size - offset, maxReadBytes));
    const count = readSync(descriptor, buffer, 0, buffer.length, offset);
    const data = buffer.subarray(0, count);
    const end = data.lastIndexOf(0x0a);
    if (end === -1) return { lines: [], nextOffset: offset };
    const lines = data.subarray(0, end).toString('utf8').split('\n').map((line) => line.replace(/\r$/, ''));
    return { lines, nextOffset: offset + end + 1 };
  } finally {
    closeSync(descriptor);
  }
}

/** The last non-empty line of a text file (the runtime's own output), at most `limit` characters. */
export function lastLine(path: string, limit = DEFAULT_RUN_SETTINGS.logLineLimit, readBytes = DEFAULT_RUN_SETTINGS.logReadBytes): string | null {
  let descriptor: number;
  try {
    descriptor = openSync(path, 'r');
  } catch {
    return null;
  }
  try {
    const size = fstatSync(descriptor).size;
    const length = Math.min(size, readBytes);
    const buffer = Buffer.alloc(length);
    readSync(descriptor, buffer, 0, length, size - length);
    const line = buffer
      .toString('utf8')
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter((item) => item !== '')
      .at(-1);
    return line === undefined ? null : line.slice(0, limit);
  } finally {
    closeSync(descriptor);
  }
}
