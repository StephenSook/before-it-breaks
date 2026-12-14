import type { MockOptions } from './index.ts';

const sizes = {
  'backlog-4641': 4641,
  'sprint-231': 231,
  'search-mixed': 101,
  workflows: 108,
  empty: 0,
};

function issue(rank: number, fields: string[], mixed: boolean) {
  const id = String(10000 + rank);
  if (fields.length === 1 && fields[0] === 'id') return { id };
  const n = rank + 1;
  const available = {
    summary: 'Item ' + n,
    status: { name: n % 7 ? 'To Do' : 'Done' },
    description: mixed && n % 3 === 0 ? '' : 'Details for item ' + n,
    parent: mixed && n % 2 ? { id: '9000', key: 'DEMO-9000' } : null,
    sprint: !mixed || n % 3 ? { id: 5, name: 'Sprint 5', state: 'active' } : null,
  };
  const all = fields.includes('*navigable') || fields.includes('*all') || fields.every(f => f.startsWith('-'));
  return {
    id, key: 'DEMO-' + n, self: 'https://jira.invalid/rest/api/3/issue/' + id, expand: '',
    fields: Object.fromEntries(Object.entries(available).filter(([key]) =>
      (all || fields.includes(key)) && !fields.includes('-' + key))),
  };
}

function numberParam(value: string | null, fallback: number) {
  if (value === null) return fallback;
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
}

// Workflow search kept offset paging and totals. Only the new route can
// include project workflows. The old name lives inside a compound ID.
function workflows(path: string, params: URLSearchParams, old: boolean, size: number, startAt: number, maxResults: number) {
  const scope = old ? 'GLOBAL' : params.get('scope');
  const active = params.get('isActive');
  // The fixture lists five project workflows, then 28 inactive and 75
  // active global workflows. Each group uses a subset of the same statuses.
  const projects = Math.max(0, size - 103);
  const rows = Array.from({ length: size }, (_, index) => {
    const project = index < projects;
    const active = project || index - projects >= 28;
    return {
      type: project ? 'PROJECT' : 'GLOBAL', active,
      name: 'Workflow ' + String(index + 1).padStart(3, '0'),
      id: String(index + 1),
      statusCount: project ? 5 : active ? 4 : 7,
    };
  }).filter(row => (!scope || row.type === scope) && (!active || String(row.active) === active));
  const slice = rows.slice(startAt, startAt + maxResults);
  const values = slice.map(({ id, name, type }) =>
    old ? { id: { name, entityId: id }, description: '' } : { id, name, scope: { type }, description: '' });
  const end = startAt + values.length;
  const isLast = end >= rows.length;
  const self = new URL(path, 'https://jira.invalid');
  self.search = params.toString();
  const next = new URL(self);
  next.searchParams.set('startAt', String(end));
  const statusCount = Math.max(0, ...slice.map(row => row.statusCount));
  const statuses = ['To Do', 'In Progress', 'Review', 'Done', 'Blocked', 'Waiting', 'Closed']
    .slice(0, statusCount).map((name, index) => ({ id: String(index + 1), name }));
  return {
    self: self.href, ...(!isLast ? { nextPage: next.href } : {}),
    startAt, maxResults, total: rows.length, isLast, values,
    ...(!old ? { statuses } : {}),
  };
}

export type Route = 'agile' | 'software' | 'search' | 'jql' | 'workflow' | 'workflows' | 'count';

/** A null page means the request could not be parsed. */
export function page(
  route: Route, path: string, params: URLSearchParams, options: MockOptions, callsBefore: number,
) {
  const { mode, dataset = 'backlog-4641', pageSize = 50 } = options;
  const moved = mode === 'moving' && callsBefore >= (options.afterCalls ?? 1);
  const total = (options.items ?? sizes[dataset]) + Number(moved);
  if (route === 'count') return { count: Math.max(0, total - Number(mode === 'late-count')) };

  const cursor = route === 'software' || route === 'jql';
  const token = params.get('nextPageToken');
  if (cursor && token !== null && !/^t[1-9]\d*$/.test(token)) return null;
  const offset = cursor ? token?.slice(1) ?? null : params.get('startAt');
  const startAt = numberParam(offset, 0);
  const maxResults = Math.min(5000, numberParam(params.get('maxResults'), pageSize));
  if (Number.isNaN(startAt) || Number.isNaN(maxResults)) return null;

  if (route === 'workflow' || route === 'workflows') {
    const size = options.items ?? (dataset === 'empty' ? 0 : sizes.workflows);
    return workflows(path, params, route === 'workflow', size, startAt, maxResults);
  }

  const fields = params.getAll('fields').flatMap(field => field.split(',')).map(f => f.trim()).filter(Boolean);
  if (!fields.length) fields.push(route === 'jql' ? 'id' : '*navigable');
  const available = total - Number(cursor && mode === 'lost-item' && total > 0);
  const remaining = Math.max(0, available - startAt);
  let length = Math.min(maxResults, remaining);
  if (cursor && mode === 'short-page' && length > 1) length = Math.floor(length / 2);
  // One answer holds half a page and no way to ask for the rest. The status is still 200.
  const lost = cursor && mode === 'lost-token' && callsBefore === (options.afterCalls ?? 0) && remaining > 1;
  if (lost) length = Math.floor(length / 2);

  // Generate only the requested slice. A move inserts a new item ahead of
  // rank zero, so even a reader of just the first page can see the change.
  const issues = Array.from({ length }, (_, i) => {
    const index = startAt + i;
    const rank = cursor && mode === 'repeated-id' && index === 1 ? 0 : index;
    return issue(rank - Number(moved), fields, dataset === 'search-mixed');
  });
  const expand = issues.length && route !== 'jql' ? { expand: 'names,schema' } : {};
  if (!cursor) return { ...expand, startAt, maxResults, total, issues };

  // A full final page still has a token. The following empty page ends
  // the walk. A deliberately short page must still point to the next item.
  const more = length > 0 && (length === maxResults || length < remaining);
  const stuck = mode === 'stuck-token' && token !== null;
  if (lost) return { ...expand, issues, isLast: false };
  const nextPageToken = stuck ? token : 't' + (startAt + length);
  return more || stuck
    ? { ...expand, issues, isLast: false, nextPageToken }
    : { ...expand, issues, isLast: true };
}
