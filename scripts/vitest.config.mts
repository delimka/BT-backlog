import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
    // Tests never read the developer's backlog.config.json: this file does not exist, so every value is its default.
    env: { BT_CONFIG_FILE: 'scripts/test/no-backlog.config.json' },
  },
});
