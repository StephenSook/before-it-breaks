import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { packCore, packQuiet } from './src/pack.ts';

/**
 * Development only: gives the pretend backend its golden rows. They are read in Node, where the reference rules can
 * work out each verdict. This plugin is added only while serving, so a build has no way to reach the golden files.
 */
function goldenRows(): Plugin {
  const id = '\0virtual:golden';
  return {
    name: 'golden-rows',
    resolveId: (source) => (source === 'virtual:golden' ? id : undefined),
    async load(found) {
      if (found !== id) return undefined;
      const { loadGolden } = await import('./dev/golden.ts');
      return `export default ${JSON.stringify(loadGolden())};`;
    },
  };
}

/**
 * The catalogue holds more about each call than the page shows. The page gets it packed: the fields a screen shows,
 * and each different date once. The types of the page know only the fields that stay.
 */
function fewerFields(): Plugin {
  return {
    name: 'fewer-fields',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replaceAll('\\', '/');
      if (file.endsWith('packages/catalogue/data/quiet.json')) return { code: JSON.stringify(packQuiet(JSON.parse(code) as Record<string, unknown>[])), map: null };
      if (!file.endsWith('packages/catalogue/data/core.json')) return undefined;
      return { code: JSON.stringify(packCore(JSON.parse(code) as { entries: Record<string, unknown>[] })), map: null };
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), fewerFields(), ...(command === 'serve' ? [goldenRows()] : [])],
  // The animation hook and the renderer must share the page's React instance.
  resolve: {
    dedupe: ['react', 'react-dom'],
    // The loader and its React hook only need the timeline. Keep both on the same core, without CSSPlugin.
    alias: [{ find: /^gsap$/, replacement: 'gsap/gsap-core.js' }],
  },
  // Jira serves our files from a folder whose address we don't know, so every link is relative.
  base: './',
  build: {
    outDir: '../app/static/page',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        comments: { legal: true },
        // Keep the first screen's shared imports together. Otherwise the handover splits them into a second preload.
        codeSplitting: { groups: [{ name: 'page', tags: ['$initial'] }] },
      },
    },
  },
}));
