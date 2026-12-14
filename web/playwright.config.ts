import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  globalTimeout: 60_000,
  forbidOnly: true,
  globalSetup: './tests/setup.ts',
  use: { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
