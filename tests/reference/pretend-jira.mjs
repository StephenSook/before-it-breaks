// A very small stand-in for Jira's old and new list calls and the count calls, only to check the golden files.
// The full one, with every failure mode, lives in `tests/mock-jira`.
// What a board or sprint answer holds was copied from live answers read on 13 December 2026:
// - an old answer is `expand, startAt, maxResults, total, issues`
// - a new answer is `expand, issues, isLast`, plus `nextPageToken` while there may be more, and never a total
// - with no items, neither of them sends `expand`
// - a page that is exactly full says `isLast: false`, even when nothing is left after it
// The search answers follow Atlassian's published description, because the old search is already switched off.
const OLD_LIST = /^\/rest\/(agile\/1\.0\/(board\/\d+\/backlog|sprint\/\d+\/issue)|api\/3\/search)$/;
const NEW_LIST = /^\/rest\/(software\/1\.0\/(board\/\d+\/backlog|sprint\/\d+\/issue)|api\/3\/search\/jql)$/;
const COUNT = /^GET \/rest\/software\/1\.0\/board\/\d+\/backlog\/approximate-count$|^POST \/rest\/api\/3\/search\/approximate-count$/;
const FIELDS = (n) => ({ summary: `Item ${n}`, status: { name: n % 7 === 0 ? 'Done' : 'To Do' }, parent: null });

/** `short`: a new page never holds more than this. `behind`: the count call is this many items late. */
export function pretendJira({ items, short = Infinity, behind = 0 }) {
  const log = [];
  const door = async ({ method, path, as, body }) => {
    const url = new URL(path, 'https://jira.invalid');
    const sent = body ? JSON.parse(body) : Object.fromEntries(url.searchParams);
    const [status, answer] = reply(`${method} ${url.pathname}`, url.pathname, sent);
    log.push({ method, path, as, status });
    return { status, headers: { 'content-type': 'application/json;charset=UTF-8' }, body: JSON.stringify(answer) };
  };
  const reply = (call, address, sent) => {
    const refused = [400, { errorMessages: ['Invalid request payload.'], errors: {} }];
    if (COUNT.test(call)) return call.startsWith('POST') && !sent.jql ? refused : [200, { count: items - behind }];
    const size = Number(sent.maxResults ?? 50);
    if (OLD_LIST.test(address)) {
      const startAt = Number(sent.startAt ?? 0);
      const issues = page(startAt, size, sent.fields ?? '*navigable');
      return [200, { ...(issues.length > 0 && { expand: 'schema,names' }), startAt, maxResults: size, total: items, issues }];
    }
    if (NEW_LIST.test(address)) {
      // The new search takes no `startAt` in a body and wants `expand` as text. A `startAt` in the address is ignored.
      if (call.startsWith('POST') && ('startAt' in sent || Array.isArray(sent.expand))) return refused;
      if (sent.nextPageToken !== undefined && !/^after-\d+$/.test(sent.nextPageToken)) return refused;
      const search = address.includes('/api/3/');
      const from = Number(sent.nextPageToken?.slice('after-'.length) ?? 0);
      const most = Math.min(size, short);
      const issues = page(from, most, sent.fields ?? (search ? 'id' : '*navigable'));
      const more = most > 0 && issues.length === most;
      return [200, { ...(issues.length > 0 && !search && { expand: 'schema,names' }), issues, ...(more && { nextPageToken: `after-${from + most}` }), isLast: !more }];
    }
    return [404, { errorMessages: ['Not found.'], errors: {} }];
  };
  const page = (from, size, wanted) => {
    const names = Array.isArray(wanted) ? wanted : wanted.split(',');
    const count = Math.max(0, Math.min(size, items - from));
    return Array.from({ length: count }, (_, i) => item(from + i + 1, names));
  };
  return { door, log };
}

function item(n, names) {
  const id = String(10_000 + n);
  if (names.length === 1 && names[0] === 'id') return { id };
  const all = FIELDS(n);
  const fields = names.includes('*navigable') ? all : Object.fromEntries(names.filter((name) => name in all).map((name) => [name, all[name]]));
  return { id, key: `DEMO-${n}`, fields };
}
