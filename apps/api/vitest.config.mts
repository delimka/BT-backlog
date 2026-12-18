import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { readTestSettings } from './test/support/test-run-settings.mjs';

const settings = readTestSettings();

// NestJS dependency injection needs decorator metadata, which esbuild does not emit; SWC does.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: settings.apiTestTimeoutMs,
    hookTimeout: settings.apiHookTimeoutMs,
    ...(settings.apiMaxWorkers === null ? {} : { maxWorkers: settings.apiMaxWorkers }),
    // The test database helper reads its values with `inject('testSettings')`.
    provide: { testSettings: settings },
  },
});
