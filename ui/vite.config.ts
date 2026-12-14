import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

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

export default defineConfig(({ command }) => ({
  plugins: [react(), ...(command === 'serve' ? [goldenRows()] : [])],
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
