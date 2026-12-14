import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { PAGE_FIELDS } from './src/schedule.ts';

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

/** The catalogue holds more about each call than the page shows. The types of the page know only the fields that stay. */
function fewerFields(): Plugin {
  return {
    name: 'fewer-fields',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('packages/catalogue/data/core.json')) return undefined;
      const core = JSON.parse(code) as { entries: Record<string, unknown>[] };
      const entries = core.entries.map((entry) => Object.fromEntries(PAGE_FIELDS.filter((name) => name in entry).map((name) => [name, entry[name]])));
      return { code: JSON.stringify({ ...core, entries }), map: null };
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), fewerFields(), ...(command === 'serve' ? [goldenRows()] : [])],
  // The animation hook and the renderer must share the page's React instance.
  resolve: { dedupe: ['react', 'react-dom'] },
  // Jira serves our files from a folder whose address we don't know, so every link is relative.
  base: './',
  build: {
    outDir: '../app/static/page',
    emptyOutDir: true,
    rolldownOptions: { output: { comments: { legal: true } } },
  },
}));
