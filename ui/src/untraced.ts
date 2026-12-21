import type { ScanReport } from '@bib/contracts';
import type { PageEntry } from './schedule.ts';

// Shared by both scan pages without loading the rest of the app copy on the web.
export const UNTRACED = {
  title: 'Addresses to check',
  noDate: 'No date given',
  more: (n: number) => `and ${n} more`,
  why: [
    'We could not trace this address to a request, so check it by hand.',
    'We could not trace these addresses to requests, so check them by hand.',
  ],
} as const;

export function omitted(report: ScanReport) {
  return Object.values(report.untracedMore ?? {}).reduce((sum, n) => sum + n, 0);
}

/** The method in the id is the catalogue's. Text alone cannot tell how a helper sends it. */
export function addressDetails(entry: PageEntry | undefined) {
  const date = entry?.planFor ?? entry?.dates.map(d => d.date).sort().at(-1) ?? null;
  const next = entry?.replacement;
  return { date, replacement: next ? next.method + ' ' + next.path : null };
}
