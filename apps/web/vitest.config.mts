import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    // Tests never read the developer's backlog.config.json: this file does not exist, so every value is its default.
    env: { BT_CONFIG_FILE: 'apps/web/test/no-backlog.config.json' },
  },
});
