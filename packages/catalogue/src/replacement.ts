import type { CallFacts, Entry } from '@bib/contracts';

function matches(template: string, path: string): boolean {
  const parts = template.split('/');
  const actual = path.split('/');
  return parts.length === actual.length && parts.every((part, i) =>
    /^\{[^{}]+\}$/.test(part) ? actual[i] !== '' : part === actual[i]);
}

/** A paging repair keeps the old entry id. The packed page reads the old path from that id. */
export function atReplacement(call: CallFacts, entry: Pick<Entry, 'id' | 'replacement'> | undefined): boolean {
  if (!entry?.replacement) return false;
  const path = call.call.path;
  return matches(entry.replacement.path, path) && !matches(entry.id.slice(entry.id.indexOf(' ') + 1), path);
}
