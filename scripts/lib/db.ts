import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { readDbEnv as readDbVariables, REPO_ROOT, scriptSettings, type DbTarget } from './config.ts';

export { loadRootEnv, REPO_ROOT, scriptSettings, type DbTarget } from './config.ts';

const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export class DbScriptError extends Error {
  override name = 'DbScriptError';
}

export function assertDatabaseName(name: string): void {
  if (!DATABASE_NAME.test(name)) {
    throw new DbScriptError(
      `Invalid database name "${name}": use lowercase letters, digits and underscores (max 63 characters)`,
    );
  }
}

/** Reads POSTGRES_USER and POSTGRES_DB and checks the database name. Messages name variables, never values. */
export function readDbEnv(env: NodeJS.ProcessEnv): DbTarget {
  let target: DbTarget;
  try {
    target = readDbVariables(env);
  } catch (error) {
    throw new DbScriptError(error instanceof Error ? error.message : String(error));
  }
  assertDatabaseName(target.database);
  return target;
}

interface RunOptions {
  /** File to send to the command's standard input. */
  stdinFile?: string;
  /** File that receives the command's standard output. */
  stdoutFile?: string;
  timeoutMs: number;
}

/**
 * Runs `docker compose exec -T db <command>` from the repository root, so the credentials stay inside the container.
 * Returns standard output when it is not redirected to a file.
 */
function composeExec(command: string[], options: RunOptions): Promise<string> {
  const args = ['compose', 'exec', '-T', scriptSettings().databaseService, ...command];
  const stdinFd = options.stdinFile === undefined ? 'ignore' : openSync(options.stdinFile, 'r');
  const stdoutFd = options.stdoutFile === undefined ? 'pipe' : openSync(options.stdoutFile, 'w');
  const closeFds = () => {
    if (typeof stdinFd === 'number') closeSync(stdinFd);
    if (typeof stdoutFd === 'number') closeSync(stdoutFd);
  };

  return new Promise((resolvePromise, reject) => {
    let child;
    try {
      child = spawn('docker', args, {
        cwd: REPO_ROOT,
        stdio: [stdinFd, stdoutFd, 'pipe'],
        timeout: options.timeoutMs,
        windowsHide: true,
      });
    } catch (error) {
      closeFds();
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error) => {
      closeFds();
      reject(new DbScriptError(`Could not run docker: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      closeFds();
      if (signal !== null) {
        reject(new DbScriptError(`${command[0]} stopped after ${options.timeoutMs} ms (signal ${signal})`));
      } else if (code !== 0) {
        reject(new DbScriptError(`${command[0]} failed with exit code ${code}: ${stderr.trim()}`));
      } else {
        resolvePromise(stdout);
      }
    });
  });
}

/** Runs one SQL statement with psql and returns the unaligned, tuples-only output. */
export async function query(target: DbTarget, sql: string): Promise<string> {
  assertDatabaseName(target.database);
  const output = await composeExec(
    ['psql', '-U', target.user, '-d', target.database, '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
    { timeoutMs: scriptSettings().queryTimeoutMs },
  );
  return output.trim();
}

export async function databaseExists(user: string, database: string): Promise<boolean> {
  assertDatabaseName(database);
  const found = await query({ user, database: 'postgres' }, `SELECT 1 FROM pg_database WHERE datname = '${database}'`);
  return found === '1';
}

/** Counts user tables, views and sequences; anything outside the system schemas makes the database non-empty. */
export async function countUserObjects(target: DbTarget): Promise<number> {
  const count = await query(
    target,
    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'",
  );
  return Number(count);
}

/** Writes a plain SQL dump of `target` to `file`. A partial dump never appears under the final name. */
export async function backupDatabase(target: DbTarget, file: string): Promise<void> {
  assertDatabaseName(target.database);
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  try {
    await composeExec(
      ['pg_dump', '-U', target.user, '-d', target.database, '--no-owner', '--no-privileges', '--encoding=UTF8'],
      { stdoutFile: partial, timeoutMs: scriptSettings().commandTimeoutMs },
    );
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/**
 * Restores a dump made by `backupDatabase` into `target`. The database is created when it does not exist. A database
 * that already holds tables is refused, so a restore never mixes into or overwrites live data.
 * Returns whether the database was created.
 */
export async function restoreDatabase(target: DbTarget, file: string): Promise<{ created: boolean }> {
  assertDatabaseName(target.database);
  if (!existsSync(file)) {
    throw new DbScriptError(`Dump file not found: ${file}`);
  }
  const exists = await databaseExists(target.user, target.database);
  if (exists) {
    const objects = await countUserObjects(target);
    if (objects > 0) {
      throw new DbScriptError(
        `Database "${target.database}" is not empty (${objects} objects). Restore into a new or empty database.`,
      );
    }
  } else {
    await query({ user: target.user, database: 'postgres' }, `CREATE DATABASE ${target.database}`);
  }
  await composeExec(
    ['psql', '-U', target.user, '-d', target.database, '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-q'],
    { stdinFile: file, timeoutMs: scriptSettings().commandTimeoutMs },
  );
  return { created: !exists };
}
