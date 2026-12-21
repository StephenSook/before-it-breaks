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

/** The row ID links to the catalogue. Only the path is known from text. */
export function addressDetails(entries: PageEntry[], path: string) {
  return entries.filter(e => e.status !== 'withdrawn' && e.id.endsWith(' ' + path)).map(entry => {
    const date = entry.planFor ?? entry.dates.map(d => d.date).sort().at(-1) ?? null;
    const next = entry.replacements ?? (entry.replacement ? [entry.replacement] : []);
    return {
      method: entry.id.split(' ')[0],
      date,
      choices: next.map(r => r.method + ' ' + r.path),
    };
  });
}
