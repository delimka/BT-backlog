// @vitest-environment node
import { exec } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

// The app collects nothing (PRD), so Next.js must not send its anonymous usage data either.
// Next reads NEXT_TELEMETRY_DISABLED once at start-up, so it is set by every script that runs `next`.
const run = promisify(exec);
const webDir = join(import.meta.dirname, '..');
const repoRoot = join(webDir, '..', '..');

const scripts = (JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> })
  .scripts;

describe('Next.js telemetry', () => {
  it('every web script that runs next disables telemetry first', () => {
    const nextScripts = Object.entries(scripts).filter(([, command]) => /(^|\s|&&)\s*next\s/.test(command));
    expect(nextScripts.map(([name]) => name)).toEqual(
      expect.arrayContaining(['dev', 'build', 'start', 'typecheck']),
    );
    for (const [name, command] of nextScripts) {
      const segments = command.split('&&').map((part) => part.trim()).filter((part) => /^(\S+=\S+\s+)*next\s/.test(part));
      for (const segment of segments) {
        expect(segment, `script "${name}"`).toMatch(/^NEXT_TELEMETRY_DISABLED=1 next /);
      }
    }
  });

  it('pnpm runs `NAME=value command` scripts on every OS (shell emulator on)', () => {
    expect(readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8')).toMatch(/^shellEmulator: true$/m);
  });

  it('next reports telemetry as disabled when started through the package scripts', async () => {
    // Through a shell: pnpm is a .cmd shim on Windows. The command is a fixed string.
    const { stdout } = await run('pnpm run --silent telemetry:status', {
      cwd: webDir,
      timeout: 60000,
      windowsHide: true,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '' },
    });
    expect(stdout).toContain('Status: Disabled');
  }, 60000);
});
