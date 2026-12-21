import type { Entry } from '@bib/contracts';
import { catalogue, lookup } from '../../../packages/catalogue/src/index.ts';

export class Refusal extends Error {}
const maxBytes = 64 * 1024;
const words = ['issues', 'total', 'isLast', 'startAt', 'maxResults', 'nextPageToken', 'default-fields', 'values', 'scope'];
export interface Facts {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  file: string;
  line: number;
  reads: string[];
}
function bad(field: string, fix: string): never {
  throw new Refusal(field + '. ' + fix);
}

function exact(raw: unknown, field: string, names: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad(field, 'Send an object with ' + names.join(', ') + '.');
  for (const key of Object.keys(raw)) {
    if (!names.includes(key)) {
      const label = /^[\w.-]{1,64}$/.test(key) ? key : 'unknown field';
      bad(field + ' (' + label + ')', 'Remove the extra field. Send only ' + names.join(', ') + '.');
    }
  }
  return raw as Record<string, unknown>;
}

export function fieldText(raw: unknown, field: string) {
  const value = exact(raw, field, [field])[field];
  if (typeof value !== 'string' || value.length > maxBytes || Buffer.byteLength(value) > maxBytes || !value.trim()) {
    bad(field, 'Send nonempty text up to 65536 bytes.');
  }
  return value;
}

export function uuid(text: string, field = 'proof_id') {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(text)) {
    bad(field, 'Use the full proof id under Details on the result or proofId from next-breaks.');
  }
  return text;
}

function decode(text: string, field: string): unknown {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return bad(field, 'Send valid JSON facts. Remove source code.'); }
  // Even in a malformed list, point to the claim itself. Bound the walk by the byte limit, not the call stack.
  const stack = [value];
  while (stack.length) {
    const next = stack.pop();
    if (!next || typeof next !== 'object') continue;
    for (const [key, child] of Object.entries(next)) {
      if (/^[\w.-]{1,64}$/.test(key) && /approv|verdict|account|person|site|result|tenant|cloudId|user/i.test(key)) {
        bad(field + ' (' + key + ')', 'Remove this claim. Send only facts about calls.');
      }
      if (child && typeof child === 'object') stack.push(child);
    }
  }
  return value;
}

function facts(raw: unknown, field: string): Facts {
  const { method, path, file, line, reads } = exact(raw, field, ['method', 'path', 'file', 'line', 'reads']);
  const inspectOnly = field.startsWith('calls_json[');
  if (method !== 'GET' && method !== 'POST' && !(inspectOnly && (method === 'PUT' || method === 'DELETE'))) {
    bad(field + '.method', inspectOnly ? 'Use GET, POST, PUT or DELETE.' : 'Use GET or POST.');
  }
  // Only the read-only catalogue lookup takes literal templates from other products.
  const listed = inspectOnly && catalogue.entries.some(entry => entry.method === method && entry.path === path);
  if (typeof path !== 'string' || path.length > 256 || path.includes('..') ||
      (!listed && !/^\/rest\/(?:[\w.-]+|\{[a-zA-Z_]\w*\})(?:\/(?:[\w.-]+|\{[a-zA-Z_]\w*\}))*$/.test(path))) {
    bad(field + '.path', 'Use a Jira /rest/ path without a host, code or query.');
  }
  if (typeof file !== 'string' || file.length > 240 || !/^(?:[\w.-]+\/)*[\w.-]+\.[cm]?[jt]sx?$/.test(file) ||
      file.includes('..')) bad(field + '.file', 'Use a relative JS or TS filename without spaces or code.');
  if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) bad(field + '.line', 'Send a positive whole line number.');
  if (!Array.isArray(reads) || reads.length > words.length || new Set(reads).size !== reads.length ||
      reads.some(word => !words.includes(word))) bad(field + '.reads', 'Send a list without duplicates. Use ' + words.join(', ') + '.');
  return { method, path, file, line, reads };
}

export function one(text: string) {
  return facts(decode(text, 'facts_json'), 'facts_json');
}

export function pullId(text: string) {
  const { pull } = exact(decode(text, 'items_json'), 'items_json', ['pull']);
  if (typeof pull !== 'string') bad('items_json.pull', 'Use the id of your saved proof.');
  return uuid(pull, 'items_json.pull');
}

export function many(text: string, field: string) {
  const list = decode(text, field);
  if (!Array.isArray(list) || list.length < 1 || list.length > 32) {
    bad(field, 'Send 1 to 32 calls. An empty list does not mean the app is fine.');
  }
  return list.map((row, i) => facts(row, field + '[' + i + ']'));
}

export const retiring = (call: Facts) => lookup(call.method, call.path);
function originalsFor(call: Facts) {
  const address = call.path.split('/');
  return catalogue.entries.filter(({ replacement: next }) => {
    if (!next || next.method !== call.method) return false;
    const parts = next.path.split('/');
    return parts.length === address.length && parts.every((part, i) => {
      const value = address[i]!;
      return part === value || (part.startsWith('{') && /^\d+$/.test(value)) ||
        (part === '{epicIdOrKey}' && /^[a-z][\w]*-\d+$/i.test(value));
    });
  });
}

function closest(call: Facts) {
  const parts = call.path.split('/');
  const score = (e: Entry) => e.path.split('/').filter((p, i) => p === parts[i]).length + Number(call.method === e.method);
  return [...catalogue.entries].sort((a, b) => score(b) - score(a)).slice(0, 3).map(e => e.id);
}

export function inspect(calls: Facts[]) {
  const rows = calls.map(facts => {
    const entry = retiring(facts);
    if (!entry) return { known: false, closest: closest(facts) };
    const { id, dates, planFor, lost, replacement } = entry;
    return { known: true, facts, id, dates, planFor, lost, replacement };
  });
  const known = rows.every(r => r.known);
  return { calls: rows, known, complete: known, say: known ? 'Only the listed calls were checked.' :
    'Some calls are unknown. Check the closest ids. No matches does not mean the app is fine.' };
}

export function advice(call: Facts, check: boolean) {
  const original = retiring(call);
  const matches = check ? originalsFor(call) : [];
  if (matches.length > 1) return {
    known: true, complete: false, kept: [], originals: matches.map(entry => entry.id),
    say: 'Several calls share this replacement. Use check-calls on the original call to see which fields it loses.',
  };
  const entry = original ?? matches[0];
  if (!entry) return { known: false, complete: false, closest: closest(call), say: 'facts_json.path. Use a listed call. Check the closest ids.' };
  const { replacement: next, family, countCall } = entry;
  const lost = call.reads.filter(r => entry.lost.some(l => l === r));
  if (check) {
    if (!call.reads.length) return { known: true, complete: false, kept: [], lost,
      say: 'facts_json.reads. List the fields the code reads before checking a repair.' };
    const kept = call.reads.filter(r => !lost.includes(r));
    return {
      known: true, complete: !original && lost.length === 0, kept, lost,
      say: original ? 'This still calls the retiring address. Check the replacement.' :
        'Compared reported reads with the catalogue only. Run a proof in Jira to compare answers.',
    };
  }
  if (!next) return { known: true, complete: false, say: 'No replacement is listed. Review this call by hand.' };
  if (family !== 'board-issues' && family !== 'search') {
    const destination = entry.replacements.find(r => r.method === next.method && r.path === next.path)?.product ?? entry.product;
    const names: Record<string, string> = {
      jira: 'Jira', 'jira-software': 'Jira Software', jsm: 'Jira Service Management', bitbucket: 'Bitbucket', confluence: 'Confluence',
    };
    const product = names[destination.toLowerCase()] ?? destination;
    const warning = family === 'workflow-search' ? 'The workflow or scope may change. ' : '';
    return { known: true, complete: false, say: warning + `Review the move to ${product} ${next.method} ${next.path} by hand.` };
  }
  const steps = [
    'Keep the same filters and requested fields.',
    'Follow nextPageToken until the last page. Do not use startAt.',
    ...(!lost.includes('total') ? [] : [
      'For an exact count, count distinct issue ids across all pages.',
      ...(countCall ? ['If an estimate is enough, label this count approximate. ' + countCall] : []),
    ]),
    'Check permissions and run a proof on the page.',
  ];
  return { known: true, complete: true, steps, lost, template: { before: entry.id, after: next.method + ' ' + next.path },
    say: 'Template only. No code was run.' };
}
