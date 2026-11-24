import { defineConfig } from '@playwright/test';

// e2e runs against the mock build (`npm run build:mock`) and the local demo site.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  webServer: {
    command: 'node ../scripts/serve.mjs ../site 4173',
    url: 'http://localhost:4173/index.html',
    reuseExistingServer: true,
  },
});
