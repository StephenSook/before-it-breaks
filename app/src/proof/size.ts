import type { CallFacts, Entry, EntryPoint } from '@bib/contracts';
import { askPatiently, type GuardInput } from '../jira/door.ts';

// How many items a question holds, asked once with Jira's count call before a check starts. It is only there to say what
// the check will cost. No verdict ever reads it.

type Tools = Pick<GuardInput, 'ask' | 'clock' | 'wait'>;

const KIND: Record<string, EntryPoint['params'][number]['kind']> = { boardId: 'board', sprintId: 'sprint', epicId: 'epic', epicIdOrKey: 'epic' };

/** The question that this call will ask with these inputs, as a count call. Null when only the code itself can say. */
export function countRequest(known: Entry, facts: CallFacts, entry: EntryPoint, args: readonly unknown[]): { method: string; path: string; body?: string } | null {
  const byKind = (kind: EntryPoint['params'][number]['kind']): string | null => {
    const places = entry.params.flatMap((param, n) => (param.kind === kind ? [n] : []));
    const value = places.length === 1 ? args[places[0] as number] : undefined;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
  };
  const jql = facts.params.jql.kind === 'none' ? '' : facts.params.jql.kind === 'from-caller' ? byKind('jql') : null;
  if (jql === null) return null;
  const found = /^(GET|POST) ([^\s?]+)(?:\?jql=(.+)| \(jql: (.+)\))?$/.exec(known.countCall ?? '');
  if (!found) return null;
  const [, method = '', path = '', inPath, inBody] = found;
  let complete = true;
  const fill = (text: string, encode: (value: string) => string): string =>
    text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = KIND[name] === undefined ? null : byKind(KIND[name]);
      complete &&= value !== null;
      return encode(value ?? '');
    });
  const place = fill(path, encodeURIComponent);
  const own = inPath ?? inBody;
  const query = [own === undefined ? '' : fill(own, (value) => value), own !== undefined && jql !== '' ? `(${jql})` : jql].filter((part) => part !== '').join(' AND ');
  if (!complete) return null;
  if (method === 'POST') return query === '' ? null : { method, path: place, body: JSON.stringify({ jql: query }) };
  return { method, path: query === '' ? place : `${place}?jql=${encodeURIComponent(query)}` };
}

export async function askCount(tools: Tools, request: { method: string; path: string; body?: string }): Promise<{ count: number | null; status: number }> {
  const { answer } = await askPatiently(request, { ...tools, endsAt: tools.clock() + 5_000 });
  if (answer.status !== 200) return { count: null, status: answer.status };
  try {
    const { count } = JSON.parse(answer.body) as { count?: unknown };
    return { count: Number.isSafeInteger(count) && (count as number) >= 0 ? (count as number) : null, status: 200 };
  } catch {
    return { count: null, status: 200 };
  }
}

/** Null when nobody can say before the code runs. The door then keeps the limit while the reads run. */
export async function sizeOf(tools: Tools, known: Entry, facts: CallFacts, entry: EntryPoint, args: readonly unknown[]): Promise<number | null> {
  const request = countRequest(known, facts, entry, args);
  return request === null ? null : (await askCount(tools, request)).count;
}
