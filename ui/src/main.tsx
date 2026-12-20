import { invoke, router, view } from '@forge/bridge';
import { agentForPage } from './agent.ts';
import { bridgeCalls } from './calls.ts';
import { entries } from './catalogue.ts';
import { startPage } from './start.tsx';
import type { PageSite } from './site.ts';
import './tokens.css';
import './page.css';

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element.');

/** The space this page was opened from. Only used to say where practice items and work items go. */
async function project(): Promise<PageSite['project']> {
  try {
    const { cloudId, extension } = await view.getContext();
    if (cloudId) site.cloudId = cloudId;
    const found = extension?.project as { id?: unknown; key?: unknown } | undefined;
    return typeof found?.id === 'string' && typeof found.key === 'string' ? { id: found.id, key: found.key } : null;
  } catch {
    return null;
  }
}

const site: PageSite = {
  project: null,
  agent: agentForPage(),
  entries,
  now: () => Date.now(),
  open: (url) => void router.open(url),
  download: (name, text) => {
    const link = document.createElement('a');
    // A calendar file says what it is, so a phone offers to add it to the calendar.
    link.href = URL.createObjectURL(new Blob([text], { type: name.endsWith('.ics') ? 'text/calendar' : 'text/plain' }));
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};
const calls = bridgeCalls((name, input) => invoke(name, input));

await startPage(root, calls, site, project());
