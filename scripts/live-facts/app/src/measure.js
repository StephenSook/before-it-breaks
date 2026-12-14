// Small pure helpers. No Forge and no Jira in here, so they can be tested alone.
import { createHash } from 'node:crypto';

const KEEP = /ratelimit|retry-after|^sunset$|^deprecation$|^link$|^warning$/;

/** Keeps the limit and shutdown headers, word for word. Everything else may name a person, so it is dropped. */
export function limitHeaders(entries) {
  return Object.fromEntries([...entries].map(([k, v]) => [k.toLowerCase(), v]).filter(([k]) => KEEP.test(k)));
}

/** Points left in the hour, if Jira says so. The header leaves the number out until the quota is nearly used. */
export function quotaLeft(headers) {
  const text = [headers['beta-ratelimit'], headers.ratelimit].filter(Boolean).join(', ');
  for (const part of text.split(',')) {
    const policy = /"((?:global|tenant)-app-quota)"/.exec(part)?.[1];
    if (!policy) continue;
    const number = (name) => { const m = new RegExp(`;\\s*${name}=(\\d+)`).exec(part); return m ? Number(m[1]) : null; };
    return { policy, left: number('r'), resetsIn: number('t') };
  }
  return null;
}

/** One hash for a list, in its order. Each text carries its length, so ['12','3'] and ['1','23'] differ. */
export function callHash(ids) {
  const h = createHash('sha256');
  for (const id of ids) h.update(`${id.length}:${id}`);
  return h.digest('hex').slice(0, 16);
}

/** Compares repeated reads. An empty read proves nothing, so it gives null and not true. */
export function sameOrder(reads) {
  if (reads.length < 2 || reads.some((r) => r.length === 0)) return { order: null, items: null };
  const one = (list) => new Set(list.map(callHash)).size === 1;
  return { order: one(reads), items: one(reads.map((r) => [...r].sort())) };
}

/** Every place where two parsed answers differ, each named once. List items share one name, so 50 changed links read as one line. */
export function differences(a, b, at = '', found = new Set()) {
  const plain = (v) => v !== null && typeof v === 'object';
  if (!plain(a) || !plain(b) || Array.isArray(a) !== Array.isArray(b)) { if (!Object.is(a, b)) found.add(at); return [...found]; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) found.add(`${at} (length)`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) differences(a[i], b[i], `${at}[]`, found);
    return [...found];
  }
  const names = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const both = (o) => Object.keys(o).filter((k) => Object.hasOwn(a, k) && Object.hasOwn(b, k)).join('\n');
  if (both(a) !== both(b)) found.add(`${at} (name order)`);
  for (const k of names) {
    const here = at ? `${at}.${k}` : k;
    if (Object.hasOwn(a, k) && Object.hasOwn(b, k)) differences(a[k], b[k], here, found); else found.add(here);
  }
  return [...found];
}
