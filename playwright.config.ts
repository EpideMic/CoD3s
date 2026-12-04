import { defineConfig, devices } from '@playwright/test';

// Locally a system browser can be used without downloading Playwright's own build:
//   PW_CHANNEL=msedge npm run test:e2e   (or chrome)
const channel = process.env.PW_CHANNEL || undefined;
// Set PW_BASE_URL to test an already running deployment instead of a local preview build.
const externalBase = process.env.PW_BASE_URL;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: externalBase ?? 'http://localhost:4173',
    ...devices['Desktop Chrome'],
    channel,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: externalBase
    ? undefined
    : {
        command: 'npm run build && npm run preview',
        url: 'http://localhost:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
