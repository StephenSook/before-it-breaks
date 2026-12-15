import type { CallFacts, Entry, EntryPoint } from '@bib/contracts';
import { askPatiently, type GuardInput } from '../jira/door.ts';

// Ask once before a check starts to estimate its cost. No verdict ever reads this number.

type Tools = Pick<GuardInput, 'ask' | 'clock' | 'wait'>;
type SizeRequest = { method: string; path: string; body?: string; field?: 'count' | 'total' };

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

/** The old page can size a board with no matching count call. It must never be used in the repair. */
export function sizeRequest(known: Entry, facts: CallFacts, entry: EntryPoint, args: readonly unknown[]): SizeRequest | null {
  if (known.path !== '/rest/agile/1.0/board/{boardId}/epic/none/issue') return countRequest(known, facts, entry, args);
  const boards = entry.params.flatMap(({ kind }, i) => kind === 'board' ? [args[i]] : []);
  const [id] = boards;
  if (boards.length !== 1 || (typeof id !== 'number' && typeof id !== 'string') || !/^\d+$/.test(String(id))) return null;
  if (facts.params.jql.kind !== 'none') return null;
  return { method: 'GET', path: known.path.replace('{boardId}', String(id)) + '?fields=id&maxResults=1', field: 'total' };
}

/** The start of Jira's error text. Jira writes it, so it holds no names of ours. */
export function errorOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { errorMessages?: unknown; message?: unknown };
    const first = Array.isArray(parsed.errorMessages) ? parsed.errorMessages[0] : parsed.message;
    return typeof first === 'string' ? first.slice(0, 120) : '';
  } catch {
    return '';
  }
}

export async function askCount(tools: Tools, { field = 'count', ...request }: SizeRequest): Promise<{ count: number | null; status: number; error: string }> {
  const { answer } = await askPatiently(request, { ...tools, endsAt: tools.clock() + 5_000 });
  if (answer.status !== 200) return { count: null, status: answer.status, error: errorOf(answer.body) };
  try {
    const count = (JSON.parse(answer.body) as Record<string, unknown>)[field];
    return { count: Number.isSafeInteger(count) && (count as number) >= 0 ? (count as number) : null, status: 200, error: '' };
  } catch {
    return { count: null, status: 200, error: '' };
  }
}

/** Null when nobody can say before the code runs. The door then keeps the limit while the reads run. */
export async function sizeOf(tools: Tools, known: Entry, facts: CallFacts, entry: EntryPoint, args: readonly unknown[]): Promise<number | null> {
  return (await sizeWithStatus(tools, known, facts, entry, args)).count;
}

/** The same, with Jira's status and the start of its error text, so that a failure can be logged. Status 0: not asked. */
export async function sizeWithStatus(tools: Tools, known: Entry, facts: CallFacts, entry: EntryPoint, args: readonly unknown[]): Promise<{ count: number | null; status: number; error: string }> {
  const request = sizeRequest(known, facts, entry, args);
  return request === null ? { count: null, status: 0, error: '' } : askCount(tools, request);
}
