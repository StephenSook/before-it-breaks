import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Jira serves our files from a folder whose address we don't know, so every link is relative.
  base: './',
  build: { outDir: '../app/static/page', emptyOutDir: true },
});
