import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'app/**/*.test.ts', 'tests/**/*.test.ts', 'scripts/**/*.test.mjs', 'web/**/*.test.ts', 'ui/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/target/**'],
    globalSetup: ['scripts/engine-for-tests.mjs'],
    allowOnly: false,
    passWithNoTests: false,
  },
});
