import { defineConfig } from 'vitest/config';
import { readTestSettings } from '../apps/api/test/support/test-run-settings.mts';

const settings = readTestSettings();

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: settings.scriptsTestTimeoutMs,
    hookTimeout: settings.scriptsTestTimeoutMs,
    // Tests never read the developer's backlog.config.json: this file does not exist, so every value is its default.
    env: { BT_CONFIG_FILE: 'scripts/test/no-backlog.config.json' },
  },
});
