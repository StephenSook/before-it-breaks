import { createServer } from 'node:http';
import { once } from 'node:events';
import { filterPage, oneFilter, type MockFilter } from './filters.ts';
import { madeUpModes } from './madeUp.ts';
import { page, type Route } from './pages.ts';

export { madeUpModes };
export type { MockFilter };
export type Mode = 'normal' | 'forbidden' | 'gone' | 'server-error' | keyof typeof madeUpModes
  | 'short-page' | 'lost-token' | 'stuck-token' | 'repeated-id' | 'lost-item' | 'moving' | 'late-count' | 'broken-json';

export interface MockOptions {
  dataset?: 'backlog-4641' | 'sprint-231' | 'search-mixed' | 'workflows' | 'empty';
  /** Overrides the dataset size. */
  items?: number;
  pageSize?: number;
  mode?: Mode;
  /** Good reads before the data moves (moving) or before the one answer that loses its token (lost-token). */
  afterCalls?: number;
  delayMs?: number;
  /** The saved filters that this person can see. */
  filters?: MockFilter[];
  /** What the approximate count finds for a query, by its exact text. Any other query gets the size of the dataset. */
  counts?: Record<string, number>;
}

interface Request {
  method: string;
  path: string;
  as: 'user' | 'app';
  body?: string;
}
interface Response {
  status: number;
  headers: Record<string, string>;
  body: string;
}
export interface LogEntry extends Request {
  query: Record<string, string | string[]>;
  status: number;
}

const board = /^\/rest\/(agile|software)\/1\.0\/(?:board\/\d+\/(?:backlog|issue|epic\/(?:\d+|none)\/issue|sprint\/\d+\/issue)|epic\/(?:\d+|none|[A-Z][A-Z0-9_]*-\d+)\/issue|sprint\/\d+\/issue)$/;
const boardCount = /^\/rest\/software\/1\.0\/board\/\d+\/(?:issue|backlog)\/approximate-count$/;

const oneFilterPath = /^\/rest\/api\/3\/filter\/(\d+)$/;

function resolve(method: string, path: string): Route | 'filters' | 'filter' | undefined {
  if (method !== 'GET' && method !== 'POST') return;
  if (method === 'GET' && path === '/rest/api/3/filter/search') return 'filters';
  if (method === 'GET' && oneFilterPath.test(path)) return 'filter';
  if (path === '/rest/api/3/search') return 'search';
  if (path === '/rest/api/3/search/jql') return 'jql';
  if (method === 'POST') return path === '/rest/api/3/search/approximate-count' ? 'count' : undefined;
  if (path === '/rest/api/3/workflow/search') return 'workflow';
  if (path === '/rest/api/3/workflows/search') return 'workflows';
  if (boardCount.test(path)) return 'count';
  const match = board.exec(path);
  if (match) return match[1] === 'agile' ? 'agile' : 'software';
}

const json = { 'content-type': 'application/json;charset=UTF-8' };
const oldHeaders = {
  agile: {
    deprecation: '@1777593600',
    sunset: 'Sat, 30 Jan 2027 00:00:00 GMT',
    link: '<https://developer.atlassian.com/changelog/#CHANGE-3193>; rel="deprecation"; type="text/html"',
  },
  workflow: {
    deprecation: '@1780358400',
    sunset: 'Tue, 2 Jun 2026 00:00:00 GMT',
    link: '<https://developer.atlassian.com/cloud/jira/platform/changelog/#CHANGE-2569>; rel="deprecation"',
  },
};
const removed = 'The requested API has been removed. Please migrate to the /rest/api/3/search/jql API. ' +
  'A full migration guideline is available at https://developer.atlassian.com/changelog/#CHANGE-2046';

function error(status: number, message: string, extra = {}): Response {
  const headers = { ...json, ...extra };
  return { status, headers, body: JSON.stringify({ errorMessages: [message], errors: {} }) };
}

function postParams(route: Route, body: string | undefined) {
  let input: unknown;
  try {
    input = JSON.parse(body ?? '');
  } catch {
    return null;
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if ('jql' in input && typeof input.jql !== 'string') return null;
  if ('maxResults' in input && !Number.isSafeInteger(input.maxResults)) return null;
  if ('fields' in input && (!Array.isArray(input.fields) ||
    input.fields.some(field => typeof field !== 'string'))) return null;
  // The new POST schema rejects these old options. A GET ignores startAt.
  if (route === 'jql' && ('startAt' in input || 'validateQuery' in input ||
    ('expand' in input && typeof input.expand !== 'string'))) return null;
  const params = new URLSearchParams();
  for (const key of ['jql', 'fields', 'startAt', 'maxResults', 'nextPageToken'] as const) {
    const value = Reflect.get(input, key);
    if (value === undefined) continue;
    if (key !== 'fields' && typeof value !== 'string' && typeof value !== 'number') return null;
    params.set(key, String(value));
  }
  return params;
}

function answer(request: Request, query: URLSearchParams, options: MockOptions, callsBefore: number): Response {
  const { method, path, body } = request;
  const route = resolve(method, path);
  if (!route) return error(404, 'No matching Jira call.');
  switch (options.mode) {
    case 'forbidden': return error(403, 'You cannot open this resource.');
    case 'gone':
      if (route === 'search') return error(410, removed);
      if (route === 'agile' || route === 'workflow') return error(410, 'The requested API has been removed.');
      break;
    case 'server-error': return error(500, 'Jira could not complete this request.');
    case 'rate-limited': return error(429, 'Try again later.', {
      'retry-after': String(madeUpModes['rate-limited'].retryAfterSeconds),
    });
    case 'broken-json': return { status: 200, headers: { ...json }, body: '{"issues":[' };
  }
  if (route === 'filters') {
    const found = filterPage(query, options.filters ?? []);
    return found ? { status: 200, headers: { ...json }, body: JSON.stringify(found) } : error(400, 'Invalid filter search.');
  }
  if (route === 'filter') {
    const found = oneFilter(oneFilterPath.exec(path)?.[1] ?? '', options.filters ?? []);
    return found ? { status: 200, headers: { ...json }, body: JSON.stringify(found) } : error(400, 'The selected filter is not available to you.');
  }
  const params = method === 'POST' ? postParams(route, body) : query;
  if (!params) return error(400, 'Invalid request payload.');
  const jql = params.get('jql')?.trim();
  const needsFilter = route === 'jql' || (route === 'count' && method === 'POST');
  if (needsFilter && (!jql || /^order\s+by\b/i.test(jql))) {
    return error(400, 'Add a search filter.');
  }
  const known = route === 'count' && method === 'POST' && jql !== undefined && Object.hasOwn(options.counts ?? {}, jql) ? options.counts?.[jql] : undefined;
  const result = known === undefined ? page(route, path, params, options, callsBefore) : { count: known };
  if (!result) return error(400, 'Invalid page parameters.');
  const extra = route === 'agile' || route === 'workflow' ? oldHeaders[route] : {};
  return { status: 200, headers: { ...json, ...extra }, body: JSON.stringify(result) };
}

/** Same string request and response bodies as the sandbox door. No network. */
export function mockDoor(initial: MockOptions = {}) {
  const log: LogEntry[] = [];
  let options: MockOptions = {};
  let calls = 0;

  // Changing mode keeps the data. Choosing a dataset clears a size override.
  function set(change: MockOptions | Mode) {
    const patch = typeof change === 'string' ? { mode: change } : change;
    options = { ...options, ...patch };
    if (patch.dataset && patch.items === undefined) delete options.items;
    calls = 0;
  }
  set(initial);

  async function send(request: Request): Promise<Response> {
    const current = options;
    const separator = request.path.indexOf('?');
    const path = separator < 0 ? request.path : request.path.slice(0, separator);
    const query = new URLSearchParams(separator < 0 ? '' : request.path.slice(separator + 1));
    const entry = { ...request, method: request.method.toUpperCase(), path };
    const reply = answer(entry, query, current, calls++);
    const recorded: LogEntry['query'] = Object.fromEntries(query);
    for (const key of Object.keys(recorded)) {
      const values = query.getAll(key);
      if (values.length > 1) recorded[key] = values;
    }
    log.push({ ...entry, query: recorded, status: reply.status });
    if (current.mode === 'slow') {
      await new Promise(resolve => setTimeout(resolve, current.delayMs ?? madeUpModes.slow.delayMs));
    }
    return reply;
  }
  return Object.assign(send, { log, set });
}

/** Bind loopback only. HTTP reads default to the user. Send x-as: app for an app read. */
export async function startMockJira(options: MockOptions = {}) {
  const door = mockDoor(options);
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) body += part;
    const reply = await door({
      method: req.method ?? 'GET', path: req.url ?? '/', as: req.headers['x-as'] === 'app' ? 'app' : 'user',
      ...(body ? { body } : {}),
    });
    res.writeHead(reply.status, reply.headers);
    res.end(reply.body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing mock Jira port.');
  const close = () => new Promise<void>((resolve, reject) => {
    server.close(err => err ? reject(err) : resolve());
  });
  return { url: 'http://127.0.0.1:' + address.port, log: door.log, set: door.set, close };
}
