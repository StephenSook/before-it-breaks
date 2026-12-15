import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { useBoxFolder } from '@bib/sandbox';
import { METRICS } from '../src/proof/metrics.ts';

// The live app hands each count to Forge under the name that is registered in the developer console.

vi.setConfig({ testTimeout: 60_000 });

const sent = vi.hoisted((): string[] => []);
vi.mock('@forge/metrics', () => ({ internalMetrics: { counter: (name: string) => ({ incr: () => void sent.push(name) }) } }));

it('sends each count to Forge under its exact name, once', async () => {
  // Forge starts the app in its own folder, where the built engine is. Here that folder is app/.
  const where = vi.spyOn(process, 'cwd').mockReturnValue(fileURLToPath(new URL('..', import.meta.url)));
  try {
    const { liveTools } = await import('../src/resolvers/live.ts');
    const { count } = liveTools();
    expect(count).toBeTypeOf('function');
    for (const name of METRICS) count?.(name);
    expect(sent).toEqual([...METRICS]);
  } finally {
    where.mockRestore();
    useBoxFolder(undefined);
  }
});
