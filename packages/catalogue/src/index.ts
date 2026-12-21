import type { Entry } from '@bib/contracts';
import core from '../data/core.json' with { type: 'json' };
import { quietNotices } from './quiet.ts';
export { quietChanges } from './quiet.ts';
export { headerDates } from './dates.ts';

export interface PublicEntry extends Entry {
  product: string;
  notices: string[];
  undated: Omit<Entry['dates'][number], 'date'>[];
  replacements: { method: string; path: string; product?: string; inSpec: boolean }[];
  parameters?: { lost: string[]; added: string[] };
  notesOnly: boolean;
  missing: string[];
}
// Our checks for a missing total have no retirement date. Keep them out of the notice list.
export function movedEntries(entries: readonly Entry[]) {
  return entries.flatMap(({ family, replacement, countCall, id }) =>
    replacement && (family === 'board-issues' || family === 'search')
      ? [{ kind: 'moved' as const, id: replacement.method + ' ' + replacement.path, ...replacement, family, countCall, replaces: id }]
      : []);
}
export const catalogue = { builtAt: core.builtAt, entries: core.entries as PublicEntry[], quiet: quietNotices, moved: movedEntries(core.entries as PublicEntry[]) };

// Prefer a literal child (such as /child/comment) over /child/{type}.
const routes = catalogue.entries.map((entry) => ({ entry, parts: entry.path.split('/') }))
  .sort((a, b) => a.entry.path.split('{').length - b.entry.path.split('{').length);

function matchesPart(product: string, template: string, value = ''): boolean {
  if (value === template) return true;
  if (!template.startsWith('{')) return false;
  if (template.endsWith('.zip')) return /^.+-issues-.+\.zip$/.test(value);
  if (value === '${...}' || /^\d+$/.test(value)) return true;
  if (product === 'confluence' && template === '{id}') return false;
  if (template === '{epicIdOrKey}') return /^[a-z][a-z0-9_]*-\d+$/i.test(value);
  if (/^\{(?:epicId|boardId|sprintId)\}$/.test(template)) return false;
  if (!value || /[{}$]/.test(value) || value === '.' || value === '..') return false;
  return true;
}

export function lookup(method: string, path: string): PublicEntry | null {
  // A hole such as ${board?.id} can contain a question mark before the query starts.
  const [pathname] = path.replace(/\$\{[^/{}]+\}/g, '${...}').split('?', 1);
  if (!pathname) return null;
  const prefix = pathname.match(/^\/(2\.0|wiki\/api\/v2)\//)?.[1];
  const actual = (prefix ? pathname.slice(prefix.length + 1) : pathname).split('/');
  const verb = method.toUpperCase();
  for (const { entry, parts } of routes) {
    if (entry.method !== verb || parts.length !== actual.length) continue;
    if (prefix && entry.product !== (prefix === '2.0' ? 'bitbucket' : 'confluence')) continue;
    if (parts.every((part, i) => matchesPart(entry.product, part, actual[i]))) return entry;
  }
  return null;
}
