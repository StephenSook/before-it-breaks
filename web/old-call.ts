// The same anonymous check as OLD_CALL in the daily monitor. Do not forward visitor data or follow redirects.
const oldCall = 'https://ecosystem.atlassian.net/rest/agile/1.0/board/1/backlog?maxResults=1';
const needsLogin = 'Client must be authenticated to access this resource.';

export default {
  async fetch(request: Request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    // A query string could make a new cache entry each time and so a new call to Atlassian.
    if (new URL(request.url).search) return new Response(null, { status: 404 });
    let status: number | null = null;
    let state: 'still-there' | 'gone' | 'unknown' = 'unknown';
    try {
      const answer = await fetch(oldCall, { redirect: 'error', signal: AbortSignal.timeout(4000) });
      status = answer.status;
      if (status === 410) state = 'gone';
      if (status === 401 && (await answer.text()).includes(needsLogin)) state = 'still-there';
    } catch {
      // A timeout or an unreadable login prompt tells us nothing about retirement.
    }
    const checkedAt = new Date(Date.now()).toISOString();
    const headers = {
      // A failed read is kept for a minute only, so one timeout does not hide the line for an hour.
      'Cache-Control': state === 'unknown' ? 'public, s-maxage=60' : 'public, s-maxage=3600, stale-while-revalidate=300',
      'Content-Type': 'application/json; charset=utf-8',
    };
    return new Response(request.method === 'HEAD' ? null : JSON.stringify({ state, status, checkedAt }), { headers });
  },
};
