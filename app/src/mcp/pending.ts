import { randomUUID } from 'node:crypto';
import { kvs, WhereConditions } from '@forge/kvs';
import { ownerOf } from '../proof/check.ts';
import type { Delivery } from '../deliver/work-item.ts';
import { SCAN_MS } from '../store/index.ts';
import { put, take } from '../store/pack.ts';
import { Refusal, retiring, type Facts } from './facts.ts';

type Pending = { actor: string; calls: Facts[]; until: number };
const prefixOf = (actor: string) => 'work:pending:' + actor + ':';

async function storedKeys(prefix: string) {
  const keys = new Set<string>();
  let cursor: string | undefined;
  do {
    const query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    const page = await (cursor ? query.cursor(cursor) : query).getMany();
    for (const row of page.results) keys.add(row.key);
    cursor = page.nextCursor;
  } while (cursor);
  return [...keys];
}

/** Each request has its own key. Concurrent tools never replace each other's list. */
export async function waiting(env: Delivery) {
  const actor = ownerOf(await env.tools.store.salt(), env.person);
  const prefix = prefixOf(actor);
  const keys = await storedKeys(prefix);
  const result: (Facts & { requestId: string; index: number; until: number })[] = [];
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const requestId = key.slice(prefix.length);
    const request = await take(env.kv, key, env.tools.clock()) as Pending | undefined;
    if (!request || request.actor !== actor) continue;
    const decisions = await Promise.all(request.calls.map((_, index) => env.kv.get('work:decision:' + requestId + ':' + index)));
    request.calls.forEach((facts, index) => {
      if (!decisions[index]) result.push({ ...facts, requestId, index, until: request.until });
    });
  }
  return result;
}

export async function requestReview(env: Delivery, calls: Facts[]) {
  const missing = calls.findIndex(c => !retiring(c));
  if (missing >= 0) throw new Refusal('items_json[' + missing + '].path. Use a retiring call from check-calls.');
  const requestId = randomUUID();
  const actor = ownerOf(await env.tools.store.salt(), env.person);
  const now = env.tools.clock();
  if (!await put(env.kv, prefixOf(actor) + requestId, { actor, calls, until: now + SCAN_MS }, { now, ttlMs: SCAN_MS, once: true })) throw new Error();
  return { known: true, complete: true, requestId, items: calls.length, until: now + SCAN_MS,
    say: 'Waiting for you. Open Before It Breaks in Jira with this request id, pick a space and review each item. Only the proposal was saved.' };
}

export async function pendingCall(env: Delivery, salt: string, requestId: string, index: number) {
  const actor = ownerOf(salt, env.person);
  const pending = await take(env.kv, prefixOf(actor) + requestId, env.tools.clock()) as Pending | undefined;
  return pending?.actor === actor ? pending.calls[index] : undefined;
}
