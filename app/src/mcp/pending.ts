import { randomUUID } from 'node:crypto';
import { ownerOf } from '../proof/check.ts';
import type { Delivery } from '../deliver/work-item.ts';
import { SCAN_MS } from '../store/index.ts';
import { put, take } from '../store/pack.ts';
import { Refusal, retiring, type Facts } from './facts.ts';

type Pending = { actor: string; calls: Facts[] };

export async function requestReview(env: Delivery, calls: Facts[]) {
  const missing = calls.findIndex(c => !retiring(c));
  if (missing >= 0) throw new Refusal('items_json[' + missing + '].path. Use a retiring call from check-calls.');
  const requestId = randomUUID();
  const actor = ownerOf(await env.tools.store.salt(), env.person);
  const now = env.tools.clock();
  if (!await put(env.kv, 'work:pending:' + requestId, { actor, calls }, { now, ttlMs: SCAN_MS, once: true })) throw new Error();
  return { known: true, complete: true, requestId, items: calls.length, until: now + SCAN_MS,
    say: 'Waiting for you. Open Before It Breaks in Jira with this request id, pick a space and review each item. Only the proposal was saved.' };
}

export async function pendingCall(env: Delivery, salt: string, requestId: string, index: number) {
  const pending = await take(env.kv, 'work:pending:' + requestId, env.tools.clock()) as Pending | undefined;
  return pending && pending.actor === ownerOf(salt, env.person) ? pending.calls[index] : undefined;
}
