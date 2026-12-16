import type { CallFacts, Need, Pins, TapeEntry } from '@bib/contracts';

/**
 * What this read really tested, worked out from the calls that we recorded. The maker's code has no say in it.
 * One tape cannot test both empty and full lists or show how requests grow as a list gets longer.
 */
export function covers(tape: readonly TapeEntry[], facts: Pick<CallFacts, 'reads'>, mustCatch: Pins['mustCatch']): Need[] {
  const good = tape.filter(({ status, bodyValid }) => status >= 200 && status <= 299 && bodyValid);
  const olds = good.filter(({ role }) => role === 'old-call');
  const news = good.filter(({ role }) => role === 'new-call');
  const found: Exclude<Need, 'zero-and-some' | 'walk-request-count'>[] = [];

  const items = [...olds, ...news].some((call) => call.items > 0);
  const number = good.some(({ role, total }) => (role === 'old-call' || role === 'count-call') && (total ?? 0) >= 1);
  // New code that uses the list must have got items. A number beside an empty list is not enough.
  if (items || (number && (olds.length > 0 || !mustCatch.includes('item')))) found.push('not-empty');

  if (olds.some(({ total = 0, pageSize = 0, items }) => pageSize > 0 && total > pageSize && items === pageSize)) found.push('total-over-one-page');
  if (olds.some((call, n) => n > 0 && call.newItems > 0 && olds.slice(0, n).some((before) => before.items > 0 && before.targetSha256 === call.targetSha256))) found.push('two-pages');

  const paths = facts.reads.fieldPaths;
  const seen = new Set([...olds, ...news].flatMap(({ fieldsSeen }) => fieldsSeen));
  if (paths.length > 0 && paths.every((path) => seen.has(path))) found.push('fields-present');

  const scopes = new Set(good.flatMap(({ scopesSeen }) => scopesSeen ?? []));
  if (scopes.has('global') && scopes.has('project')) found.push('scope-seen');
  return found;
}
