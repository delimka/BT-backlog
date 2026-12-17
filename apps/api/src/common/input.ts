/**
 * Validation of request input, framework-free. Every failure names the field, so the API can answer 400 with a
 * message the caller can act on (`InputErrorFilter` turns `InputError` into that response).
 */

export class InputError extends Error {
  override name = 'InputError';

  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

export type Fields = Record<string, unknown>;

/**
 * Longest accepted text per field, in characters. Keeps names within the unique index row limit and stops
 * oversized bodies from reaching the database. Fields not listed get `DEFAULT_MAX_LENGTH`.
 */
const MAX_LENGTH: Readonly<Record<string, number>> = { name: 200, repositoryPath: 1000, workspacePath: 1000, title: 300 };
const DEFAULT_MAX_LENGTH = 20000;

/** The largest PostgreSQL `bigint`; ids above it cannot exist. */
const MAX_ID = 9223372036854775807n;

/**
 * Checks that the input is a plain object holding only allowed fields. `what` names the input in messages
 * ("body", "query"). Fields listed in `readOnly` get their own message.
 */
export function readFields(
  input: unknown,
  what: string,
  allowed: readonly string[],
  readOnly: Readonly<Record<string, string>> = {},
): Fields {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new InputError(what, `${what} must be a JSON object`);
  }
  for (const field of Object.keys(input)) {
    const reason = Object.hasOwn(readOnly, field) ? readOnly[field] : undefined;
    if (reason !== undefined) throw new InputError(field, `${field} ${reason}`);
    if (!allowed.includes(field)) throw new InputError(field, `${field} is not a known field`);
  }
  return input as Fields;
}

/** A non-empty string after trimming; returns the trimmed text. */
export function requiredText(fields: Fields, field: string): string {
  const text = optionalText(fields, field);
  if (text === undefined) throw new InputError(field, `${field} is required`);
  if (text === '') throw new InputError(field, `${field} must not be empty`);
  return text;
}

/** A string that may be empty, or undefined when absent. Leading and trailing spaces are removed. */
export function optionalText(fields: Fields, field: string): string | undefined {
  const value = fields[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new InputError(field, `${field} must be a string`);
  // PostgreSQL text cannot hold NUL; without this check the insert fails with a 500.
  if (value.includes('\u0000')) throw new InputError(field, `${field} must not contain a NUL character`);
  const text = value.trim();
  const max = Object.hasOwn(MAX_LENGTH, field) ? MAX_LENGTH[field]! : DEFAULT_MAX_LENGTH;
  if (text.length > max) throw new InputError(field, `${field} must be at most ${max} characters`);
  return text;
}

/** Like `requiredText`, but the field may be absent. */
export function optionalNonEmptyText(fields: Fields, field: string): string | undefined {
  return fields[field] === undefined ? undefined : requiredText(fields, field);
}

export function optionalOneOf<T extends string>(fields: Fields, field: string, values: readonly T[]): T | undefined {
  const value = fields[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw new InputError(field, `${field} must be one of: ${values.join(', ')}`);
  }
  return value as T;
}

export function requiredOneOf<T extends string>(fields: Fields, field: string, values: readonly T[]): T {
  const value = optionalOneOf(fields, field, values);
  if (value === undefined) throw new InputError(field, `${field} is required`);
  return value;
}

export function requiredNonNegativeInteger(fields: Fields, field: string): number {
  const value = fields[field];
  if (value === undefined) throw new InputError(field, `${field} is required`);
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new InputError(field, `${field} must be a whole number of 0 or more`);
  }
  return value;
}

/** Returns the id when the text can be a stored id (a positive `bigint`), else undefined. */
export function parseId(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value)) return undefined;
  return BigInt(value) <= MAX_ID ? value : undefined;
}

export function requiredId(fields: Fields, field: string): string {
  const id = optionalId(fields, field);
  if (id === undefined) throw new InputError(field, `${field} is required`);
  return id;
}

export function optionalId(fields: Fields, field: string): string | undefined {
  const value = fields[field];
  if (value === undefined) return undefined;
  const id = parseId(value);
  if (id === undefined) throw new InputError(field, `${field} must be an id: a positive whole number as a string`);
  return id;
}
