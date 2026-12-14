import type { Catalogue, Entry } from '@bib/contracts';
import core from '../data/core.json' with { type: 'json' };

// The feed has one completion time for the whole snapshot. Each header has its own read time.
export const catalogue: Catalogue = core as Catalogue;

const routes = catalogue.entries.map((entry) => ({ entry, parts: entry.path.split('/') }));

function matchesPart(template: string, value = ''): boolean {
  if (value === template) return true;
  if (!template.startsWith('{')) return false;
  if (value === '${...}' || /^\d+$/.test(value)) return true;
  // Only the standalone epic route takes an issue key. "none" has its own route and count.
  return template === '{epicIdOrKey}' && /^[a-z][a-z0-9_]*-\d+$/i.test(value);
}

export function lookup(method: string, path: string): Entry | null {
  // A hole such as ${board?.id} can contain a question mark before the query starts.
  const [pathname] = path.replace(/\$\{[^/{}]+\}/g, '${...}').split('?', 1);
  if (!pathname) return null;
  const actual = pathname.split('/');
  const verb = method.toUpperCase();
  for (const { entry, parts } of routes) {
    if (entry.method !== verb || parts.length !== actual.length) continue;
    if (parts.every((part, i) => matchesPart(part, actual[i]))) return entry;
  }
  return null;
}
