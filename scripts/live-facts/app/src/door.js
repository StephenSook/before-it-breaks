// The only way out to Jira. Reads pass: any GET under /rest/, and two searches that Atlassian reads by POST.
const READ_POSTS = new Set(['/rest/api/3/search/jql', '/rest/api/3/search/approximate-count']);

/** Returns null when the request may go out, or the reason why not. */
export function refuse(method, path) {
  if (typeof path !== 'string' || !path.startsWith('/rest/')) return 'the path does not start with /rest/';
  const bare = path.split('?')[0];
  if (/[\\\s]|%2e|%2f|%5c/i.test(bare) || bare.split('/').includes('..')) return 'the path is not plain';
  if (method === 'GET') return null;
  if (method === 'POST' && READ_POSTS.has(path)) return null;
  return `${method} is not a read we know`;
}
