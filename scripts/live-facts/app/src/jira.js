import api, { assumeTrustedRoute } from '@forge/api';
import { refuse } from './door.js';
import { limitHeaders, quotaLeft } from './measure.js';

/** One read of Jira. `seen` is what we write down; `body` is the parsed answer, or null. */
export async function ask(who, method, path, send) {
  const why = refuse(method, path);
  if (why) throw new Error(`Not sent: ${why}`);
  const me = who === 'app' ? api.asApp() : api.asUser();
  const headers = { Accept: 'application/json', ...(send && { 'Content-Type': 'application/json' }) };
  const at = new Date().toISOString();
  const t = performance.now();
  const r = await me.requestJira(assumeTrustedRoute(path), { method, headers, ...(send && { body: JSON.stringify(send) }) });
  const text = await r.text();
  const ms = Math.round(performance.now() - t);
  let body = null;
  try { body = JSON.parse(text); } catch { /* the status and the size say enough */ }
  const kept = limitHeaders(r.headers.entries());
  const seen = { who, method, path, ...(send && { send }), status: r.status, at, ms, bytes: Buffer.byteLength(text), headers: kept, quota: quotaLeft(kept) };
  if (r.status >= 400) seen.said = text.slice(0, 400);
  return { seen, body, headerNames: [...r.headers.keys()] };
}

export const ids = (body) => (body?.issues ?? []).map((i) => String(i.id));

/** The shape of a list answer, without any item in it. */
export function shape(body) {
  if (!body) return null;
  const { issues, nextPageToken, ...rest } = body;
  const list = ids(body);
  return { items: list.length, unique: new Set(list).size, names: Object.keys(body), hasToken: Boolean(nextPageToken),
    ...Object.fromEntries(['total', 'startAt', 'maxResults', 'isLast', 'count'].filter((k) => k in rest).map((k) => [k, rest[k]])),
    ...(issues?.[0] && { itemNames: Object.keys(issues[0]) }) };
}
