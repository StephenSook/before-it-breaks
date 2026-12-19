// Development and tests only. The same page as in Jira, on a pretend backend. `vite build` never reads this file.
import golden from 'virtual:golden';
import { entries } from '../src/catalogue.ts';
import { startPage } from '../src/start.tsx';
import type { PageSite } from '../src/site.ts';
import '../src/tokens.css';
import '../src/page.css';
import { CASES, type CaseName } from './cases.ts';
import { pretend } from './pretend.ts';

declare global {
  interface Window {
    /** What the page asked the world to do, for the tests to read. */
    pretendSaw: { opened: string[]; downloads: { name: string; text: string }[]; picks: number[] };
  }
}

const query = new URLSearchParams(location.search);
const name = (query.get('case') ?? 'film') as CaseName;
const play = CASES[name];
if (play === undefined) throw new Error(`No case named ${name}. Try one of: ${Object.keys(CASES).join(', ')}`);

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element.');

window.pretendSaw = { opened: [], downloads: [], picks: [] };
// `?now=2027-01-31T00:00:00Z` moves the calendar, to see the page after a date has passed.
const shift = query.has('now') ? Date.parse(query.get('now') as string) - Date.now() : 0;
const site: PageSite = {
  cloudId: 'local',
  project: query.has('no-space') ? null : { id: '10000', key: 'DEMO' },
  entries,
  now: () => Date.now() + shift,
  open: (url) => void window.pretendSaw.opened.push(url),
  download: (file, text) => void window.pretendSaw.downloads.push({ name: file, text }),
};

const backend = pretend(golden, play, Number(query.get('speed') ?? 400));
await startPage(root, {
  ...backend,
  runStep(input) {
    if (input.which === 'control' && input.position !== undefined) window.pretendSaw.picks.push(input.position);
    return backend.runStep(input);
  },
}, site, Promise.resolve(site.project));
