import { createHash } from 'node:crypto';
import { calendarDay } from '../../../packages/catalogue/src/dates.ts';

const docs = 'https://developer.atlassian.com';
export const specifications = {
  'jira-platform-v3': docs + '/cloud/jira/platform/swagger-v3.v3.json',
  'jira-software': docs + '/cloud/jira/software/swagger.v3.json',
  jsm: docs + '/cloud/jira/service-desk/swagger.v3.json',
  'jsm-ops': docs + '/cloud/jira/service-desk-ops/swagger.v3.json',
  'confluence-v1': docs + '/cloud/confluence/swagger.v3.json',
  'confluence-v2': docs + '/cloud/confluence/openapi-v2.v3.json',
  bitbucket: docs + '/cloud/bitbucket/swagger.v3.json',
};
export const groups = ['rest-jira-cloud-platform', 'rest-jsw-cloud', 'rest-jsm-cloud', 'rest-confluence-cloud', 'rest-bitbucket-cloud'];
export const feedUrl = 'https://dac-changelogs.services.atlassian.com/changes?apiGroups=' + groups.join(',') + '&limit=50&offset=';
export type Source = keyof typeof specifications | 'feed';
export const hash = (s: string) => createHash('sha256').update(s).digest('base64url');
export interface Fact {
  hash: string;
  date: string | null;
  words: string;
  retiring: boolean;
}
export interface Index {
  count: number;
  items: Record<string, Fact & { text?: string }>;
}
export interface Change {
  id: string;
  key: string;
  source: Source;
  kind: 'new retirement' | 'withdrawn' | 'edited words' | 'moved date';
  before: Fact | null;
  after: Fact | null;
  words: string;
  url: string;
  observedAt: string;
  status: 'waits for a person' | 'seen';
}

export function object(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw Error('Expected an object.');
  return x as Record<string, unknown>;
}

// Keep dates and card targets in the rendered text. Local editor IDs are not changes.
export function noticeText(node: unknown, depth = 0): string {
  if (depth > 48) throw Error('Too many nested fields.');
  const n = object(node);
  if (typeof n.type !== 'string') throw Error('Missing text type.');
  if (n.type === 'text') {
    if (typeof n.text !== 'string') throw Error('Unreadable text.');
    return n.text;
  }
  if (n.type === 'date') {
    const ms = object(n.attrs ?? {}).timestamp;
    const date = new Date(Number(ms));
    return /^\d{12,13}$/.test(String(ms)) && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : 'date unknown';
  }
  if (n.type === 'hardBreak') return '\n';
  if (n.type.endsWith('Card')) return String(object(n.attrs ?? {}).url ?? '');
  if (n.content === undefined && n.type !== 'doc') return '';
  if (!Array.isArray(n.content)) throw Error('Unreadable notice.');
  const text = n.content.map(child => noticeText(child, depth + 1)).join('');
  return /^(paragraph|heading|tableRow|codeBlock)$/.test(n.type) ? text + '\n' : text;
}

const datePattern = /\b(?:20\d{2}-\d\d-\d\d|\d{1,2} [A-Za-z]+ 20\d{2}|[A-Za-z]+ \d{1,2},? 20\d{2})\b/g;
const retirement = /deprecat|remov(?:ed|ing|al)|retir|stops? working|sunset|discontinu/i;
const cancelled = /(?:deprecation|removal|retirement).{0,45}(?:withdrawn|cancelled|canceled|reversed)|no longer (?:be |being )?(?:retired|removed|deprecated)/i;

function fact(text: string, retiring: boolean, effective?: string): Fact {
  const lines = text.split('\n');
  const dates = (s: string) => [...s.matchAll(datePattern)].map(m => calendarDay(m[0])).filter(d => d !== null);
  const dated = lines.filter(line => retirement.test(line) && dates(line).length);
  const days = new Set(dates(dated.length ? dated.join('\n') : text));
  const date = effective ? calendarDay(effective) : days.size === 1 ? [...days][0]! : null;
  const focus = dated[0] ?? lines.find(line => retirement.test(line)) ?? text;
  const start = Math.max(0, focus.search(retirement) - 90);
  const words = focus.slice(start, start + 460).trim();
  return { hash: hash(JSON.stringify([text, retiring, effective])), date, words, retiring };
}

export function feedIndex(changes: unknown[]): Index {
  const items: Index['items'] = {};
  for (const change of changes) {
    const { key, summary, type, description, moreDetails } = object(change);
    if (typeof key !== 'string' || !/^CHANGE-\d+$/.test(key) || items[key] ||
        typeof summary !== 'string' || typeof type !== 'string') throw Error('Invalid or repeated notice.');
    const body = noticeText(description);
    const details = moreDetails == null ? '' : noticeText(moreDetails);
    const text = [summary, body, details].join('\n');
    const retires = type === 'Deprecation Notice' || type === 'Removed' ||
      /\b(?:will be removed|stops working|deprecat(?:ing|ion of)|will be retired)\b/i.test(text);
    const item = fact(text, retires && !cancelled.test(text));
    item.hash = hash(JSON.stringify([type, summary, body, details]));
    if (!item.retiring) item.words = summary;
    items[key] = item.retiring ? { ...item, text } : item;
  }
  return { count: changes.length, items };
}

export function specIndex(data: unknown): Index {
  const doc = object(data);
  if (doc.swagger !== '2.0' && !(typeof doc.openapi === 'string' && doc.openapi.startsWith('3.'))) {
    throw Error('Expected OpenAPI.');
  }
  const items: Index['items'] = {};
  let count = 0;
  for (const [path, methods] of Object.entries(object(doc.paths))) {
    if (!path.startsWith('/')) throw Error('Invalid path.');
    for (const [verb, value] of Object.entries(object(methods))) {
      if (!/^(get|post|put|delete|patch)$/.test(verb)) continue;
      count++;
      const op = object(value);
      if (op.description != null && typeof op.description !== 'string') throw Error('Invalid description.');
      if (op.deprecated != null && typeof op.deprecated !== 'boolean') throw Error('Invalid flag.');
      const words = [op.summary, op.description].join('\n')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*\x60]/g, '')
        .split('\n').filter(line => retirement.test(line)).join('\n').trim();
      const changes = op['x-changes'] ?? [];
      if (!Array.isArray(changes)) throw Error('Invalid changes.');
      const removal = changes.map(object).find(x => x.type === 'removed');
      const effective = typeof removal?.effective === 'string' ? removal.effective : undefined;
      const item = fact(words, true, effective);
      // A passing reference to some other deprecated field is not a dated retirement.
      if (!op.deprecated && !removal && !item.date && !/stops working|will be removed|will be retired/i.test(words)) continue;
      item.hash = hash(JSON.stringify([item.hash, !!op.deprecated, removal?.details]));
      items[verb.toUpperCase() + ' ' + path] = item;
    }
  }
  if (!count) throw Error('Empty spec.');
  return { count, items };
}

// Keep the full text in the current index only. Show a short excerpt around the first edit.
function excerpt(item: Index['items'][string] | undefined, offset?: number): Fact | null {
  if (!item) return null;
  const { text, ...fact } = item;
  if (text && offset !== undefined) {
    const start = Math.max(0, offset - 100);
    fact.words = text.slice(start, start + 460).trim() || fact.words;
  }
  return fact;
}

export function compare(source: Source, old: Index, next: Index, observedAt: string): Change[] {
  const changes: Change[] = [];
  for (const key of new Set([...Object.keys(old.items), ...Object.keys(next.items)])) {
    const prior = old.items[key];
    const current = next.items[key];
    if (prior?.hash === current?.hash || (!prior?.retiring && !current?.retiring)) continue;
    let offset: number | undefined;
    if (prior?.text && current?.text && prior.date === current.date && prior.text !== current.text) {
      offset = 0;
      while (prior.text[offset] === current.text[offset]) offset++;
    }
    const before = excerpt(prior, offset);
    const after = excerpt(current, offset);
    const kind = !after?.retiring ? 'withdrawn' : !before?.retiring || (!before.date && after.date) ? 'new retirement'
      : before.date && after.date && before.date !== after.date ? 'moved date' : 'edited words';
    changes.push({
      id: hash(JSON.stringify([source, key, before?.hash, after?.hash, observedAt])),
      source, key, kind, before, after, observedAt, status: 'waits for a person',
      words: after?.words || before?.words || 'Words unavailable.',
      url: source === 'feed' ? docs + '/changelog/#' + key : specifications[source],
    });
  }
  return changes;
}
