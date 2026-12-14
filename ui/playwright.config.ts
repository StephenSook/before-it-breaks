import { defineConfig } from '@playwright/test';

/** Several copies of this repo can run their browser tests on one computer. PAGE_PORT gives each its own port. */
const port = Number(process.env.PAGE_PORT ?? 5199);

/** Browser tests of the page on its pretend backend. Run from this folder: `npx playwright test`. */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 90_000,
  workers: 2,
  forbidOnly: true,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, browserName: 'chromium', viewport: { width: 1120, height: 714 } },
  webServer: {
    command: `node ../node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/dev.html`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
