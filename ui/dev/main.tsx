// Development and tests only. The same page as in Jira, on a pretend backend. `vite build` never reads this file.
import { catalogue } from '@bib/catalogue';
import golden from 'virtual:golden';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App.tsx';
import { frameHasSize } from '../src/frame.ts';
import type { PageSite } from '../src/site.ts';
import '../src/tokens.css';
import '../src/page.css';
import { CASES, type CaseName } from './cases.ts';
import { pretend } from './pretend.ts';

declare global {
  interface Window {
    /** What the page asked the world to do, for the tests to read. */
    pretendSaw: { opened: string[]; downloads: { name: string; text: string }[] };
  }
}

const query = new URLSearchParams(location.search);
const name = (query.get('case') ?? 'film') as CaseName;
const play = CASES[name];
if (play === undefined) throw new Error(`No case named ${name}. Try one of: ${Object.keys(CASES).join(', ')}`);

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element.');

window.pretendSaw = { opened: [], downloads: [] };
// `?now=2027-01-31T00:00:00Z` moves the calendar, to see the page after a date has passed.
const shift = query.has('now') ? Date.parse(query.get('now') as string) - Date.now() : 0;
const site: PageSite = {
  project: query.has('no-space') ? null : { id: '10000', key: 'DEMO' },
  entries: catalogue.entries,
  now: () => Date.now() + shift,
  open: (url) => void window.pretendSaw.opened.push(url),
  download: (file, text) => void window.pretendSaw.downloads.push({ name: file, text }),
};

await frameHasSize();
createRoot(root).render(
  <StrictMode>
    <App calls={pretend(golden, play, Number(query.get('speed') ?? 400))} site={site} />
  </StrictMode>,
);
