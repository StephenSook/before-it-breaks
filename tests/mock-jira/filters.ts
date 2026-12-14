// Saved filters, the way Jira's filter search and its single filter read give them.

export interface MockFilter {
  id: string;
  name: string;
  jql: string;
  /** The account that owns it. Without one it belongs to somebody else. */
  owner?: string;
  favourite?: boolean;
  approximateLastUsed?: string | null;
}

/** What Jira takes in `expand` for filters. Anything else is a 400. */
const EXPANDS = ['description', 'favourite', 'favouritedCount', 'jql', 'owner', 'searchUrl', 'sharePermissions', 'editPermissions', 'isWritable', 'approximateLastUsed', 'subscriptions', 'viewUrl'];

const self = (id: string) => 'https://jira.invalid/rest/api/3/filter/' + id;

function shown({ id, name, jql, owner = 'someone-else', favourite = false, approximateLastUsed = null }: MockFilter, expand: string[]) {
  return {
    self: self(id), id, name,
    ...(expand.includes('jql') ? { jql } : {}),
    ...(expand.includes('favourite') ? { favourite } : {}),
    ...(expand.includes('approximateLastUsed') ? { approximateLastUsed } : {}),
    ...(expand.includes('owner') ? { owner: { accountId: owner, accountType: 'atlassian', active: true, displayName: 'A Person' } } : {}),
  };
}

const whole = (value: string | null, fallback: number) => (value === null ? fallback : /^\d+$/.test(value) ? Number(value) : NaN);

/** One page of the filter search. Null means the request could not be read. */
export function filterPage(params: URLSearchParams, filters: MockFilter[]) {
  const expand = (params.get('expand') ?? '').split(',').filter(Boolean);
  const startAt = whole(params.get('startAt'), 0);
  const maxResults = whole(params.get('maxResults'), 50);
  if (expand.some(name => !EXPANDS.includes(name)) || !Number.isSafeInteger(startAt) || !Number.isSafeInteger(maxResults)) return null;
  const values = filters.slice(startAt, startAt + maxResults).map(filter => shown(filter, expand));
  return { self: 'https://jira.invalid/rest/api/3/filter/search?' + params, maxResults, startAt, total: filters.length, isLast: startAt + values.length >= filters.length, values };
}

/** One filter as its own read gives it: with its query, its owner and whether it is a favourite. */
export function oneFilter(id: string, filters: MockFilter[]) {
  const found = filters.find(filter => filter.id === id);
  return found && shown(found, ['jql', 'favourite', 'owner']);
}
