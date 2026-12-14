import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  // The first run on a clean machine also builds the Rust engine. Each test still has 30 seconds.
  globalTimeout: 300_000,
  forbidOnly: true,
  globalSetup: './tests/setup.ts',
  use: { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
