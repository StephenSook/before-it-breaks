import { randomUUID } from 'node:crypto';
import { kvs, WhereConditions } from '@forge/kvs';
import { historyOf } from '../deliver/history.ts';
import type { Selection } from '../deliver/pull-calls.ts';
import { ownerOf } from '../proof/check.ts';
import type { Delivery } from '../deliver/work-item.ts';
import { SCAN_MS } from '../store/index.ts';
import { sha256 } from '../proof/hash.ts';
import { lock, put, take } from '../store/pack.ts';
import { Refusal, retiring, type Facts } from './facts.ts';

type Pending = { actor: string; calls: Facts[]; until: number; pull?: Selection };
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
  const result: (Facts & { requestId: string; index: number; until: number; pull?: Selection })[] = [];
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const requestId = key.slice(prefix.length);
    const request = await take(env.kv, key, env.tools.clock()) as Pending | undefined;
    // A pull request an agent asked for before the tool stopped taking them has no review on the page: it is not listed.
    if (!request || request.actor !== actor || request.pull) continue;
    const decisions = await Promise.all(request.calls.map((_, index) => env.kv.get('work:decision:' + requestId + ':' + index)));
    request.calls.forEach((facts, index) => {
      if (!decisions[index]) result.push({ ...facts, requestId, index, until: request.until,
        ...(request.pull ? { pull: request.pull } : {}) });
    });
  }
  return result;
}

export async function requestPull(env: Delivery, proofId: string) {
  const history = await historyOf(env, proofId);
  if (!history || history.running || history.proof.origin !== 'live' || history.proof.planted !== undefined ||
      history.summary.scope !== 'code' || history.summary.result !== 'SAME' || !history.summary.receipt) {
    throw new Refusal('items_json.pull. Use your live SAME ANSWER proof for the whole repair.');
  }
  const { scanId, callId, level, facts: { call, file, line } } = history.proof;
  return requestReview(env, [{ file, line, method: call.method, path: call.path, reads: [] }], { scanId, callId, proofId, level });
}

type Slot = { requestId: string; until: number; digests: string[] };

/** The query used to display the list can lag a write. Count from the person's saved places under one lock. */
async function reserve({ kv, tools }: Delivery, actor: string, requested: Facts[], pull?: Selection) {
  const key = 'work:places:' + actor;
  const unique = new Map(requested.map(call => [sha256(JSON.stringify([call, pull])), call]));
  if (unique.size > 10) throw new Refusal('Send up to 10 proposals at a time.');
  for (let n = 0; n < 20; n++) {
    const now = tools.clock();
    const release = await lock(kv, key + ':lock', { now, ttlMs: 30_000 });
    if (!release) {
      await tools.wait(100);
      continue;
    }
    try {
      const saved = (await take(kv, key, now) ?? []) as Slot[];
      const active: Slot[] = [];
      const waiting = new Map<string, Slot>();
      for (const slot of saved) {
        if (slot.until <= now) continue;
        const decisions = await Promise.all(slot.digests.map((_, i) => kv.get('work:decision:' + slot.requestId + ':' + i)));
        if (decisions.every(Boolean)) continue;
        active.push(slot);
        slot.digests.forEach((digest, i) => {
          if (!decisions[i]) waiting.set(digest, slot);
        });
      }
      const requestedKeys = [...unique.keys()];
      const positions = (added?: Slot) => requestedKeys.map(digest => {
        const prior = waiting.get(digest);
        const slot = prior ?? added!;
        return { requestId: slot.requestId, index: slot.digests.indexOf(digest), until: slot.until, existing: !!prior };
      });
      const digests = requestedKeys.filter(digest => !waiting.has(digest));
      if (!digests.length) return positions();
      const calls = digests.map(digest => unique.get(digest)!);
      const ends = [...waiting.values()].map(slot => slot.until);
      const excess = ends.length + calls.length - 10;
      if (excess > 0) {
        const until = ends.sort((a, b) => a - b)[excess - 1]!;
        const minutes = Math.ceil((until - now) / 60_000);
        throw new Refusal(`You can have 10 proposals waiting, so review one or try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
      }
      const slot = { requestId: randomUUID(), until: now + SCAN_MS, digests };
      const pending = { actor, calls, until: slot.until, ...(pull ? { pull } : {}) };
      const keep = { now, ttlMs: SCAN_MS };
      const name = prefixOf(actor) + slot.requestId;
      if (!await put(kv, name, pending, { ...keep, once: true })) throw new Error();
      await put(kv, key, [...active, slot], keep);
      return positions(slot);
    } finally {
      await release();
    }
  }
  throw new Refusal('Another proposal is being saved, so try again in 1 minute.');
}

export async function requestReview(env: Delivery, calls: Facts[], pull?: Selection) {
  const missing = calls.findIndex(c => !retiring(c));
  if (missing >= 0) throw new Refusal('items_json[' + missing + '].path. Use a retiring call from check-calls.');
  const actor = ownerOf(await env.tools.store.salt(), env.person);
  const proposals = await reserve(env, actor, calls, pull);
  const existingItems = proposals.filter(p => p.existing).length;
  const newItems = proposals.length - existingItems;
  const first = proposals[0];
  const single = first && proposals.every(p => p.requestId === first.requestId);
  return { known: true, complete: true, items: proposals.length, newItems, existingItems, proposals,
    ...(single && { requestId: first.requestId, until: first.until }),
    say: pull ? 'Open Before It Breaks in Jira to review the pull request. Nothing was sent to GitHub.' :
      `Waiting for you. ${newItems} new, ${existingItems} already waiting. Open Before It Breaks in Jira, pick a space and review each item.` };
}

export async function pendingCall(env: Delivery, salt: string, requestId: string, index: number) {
  const actor = ownerOf(salt, env.person);
  const pending = await take(env.kv, prefixOf(actor) + requestId, env.tools.clock()) as Pending | undefined;
  return pending?.actor === actor && !pending.pull ? pending.calls[index] : undefined;
}

export async function pendingPull(env: Delivery, salt: string, input: Selection) {
  const actor = ownerOf(salt, env.person);
  const pending = await take(env.kv, prefixOf(actor) + input.requestId, env.tools.clock()) as Pending | undefined;
  const pull = pending?.pull;
  if (pending?.actor !== actor || !pull || pull.proofId !== input.proofId || pull.scanId !== input.scanId ||
      pull.callId !== input.callId || pull.level !== input.level) return false;
  return !await env.kv.get('work:decision:' + input.requestId + ':0');
}
