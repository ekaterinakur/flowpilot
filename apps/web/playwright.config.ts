import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    // Use an existing Chrome locally; CI can install Playwright Chromium instead.
    channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome',
  },
  webServer: [
    {
      command: 'pnpm --filter api test:frontend-server',
      cwd: '../..',
      url: 'http://127.0.0.1:3101/api/health/ready',
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: 'pnpm dev --hostname 127.0.0.1 --port 3100',
      url: 'http://127.0.0.1:3100/connections/github',
      env: { API_ORIGIN: 'http://127.0.0.1:3101', GITHUB_APP_SLUG: 'flowpilot-browser-fixture' },
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
  ],
});
