import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test/e2e',
  workers: 1,
  timeout: 60_000,
  use: { baseURL: 'http://127.0.0.1:3100', browserName: 'chromium', trace: 'off' },
  reporter: 'list',
  webServer: {
    command: 'pnpm exec next dev --hostname 127.0.0.1 --port 3100',
    url: 'http://127.0.0.1:3100',
    env: { NEXT_TELEMETRY_DISABLED: '1', API_PORT: '3101' },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
