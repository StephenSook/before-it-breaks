import { catalogue } from '@bib/catalogue';
import { invoke, router, view } from '@forge/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { bridgeCalls } from './calls.ts';
import { frameHasSize } from './frame.ts';
import type { PageSite } from './site.ts';
import './tokens.css';
import './page.css';

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element.');

/** The space this page was opened from. Only used to say where practice items and work items go. */
async function project(): Promise<PageSite['project']> {
  try {
    const found = (await view.getContext()).extension?.project as { id?: unknown; key?: unknown } | undefined;
    return typeof found?.id === 'string' && typeof found.key === 'string' ? { id: found.id, key: found.key } : null;
  } catch {
    return null;
  }
}

const site: PageSite = {
  project: await project(),
  entries: catalogue.entries,
  now: () => Date.now(),
  open: (url) => void router.open(url),
  download: (name, text) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};
const calls = bridgeCalls((name, input) => invoke(name, input));

await frameHasSize();
createRoot(root).render(
  <StrictMode>
    <App calls={calls} site={site} />
  </StrictMode>,
);
