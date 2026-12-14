import { Plain } from '../plain.ts';
import type { Kv } from './kv.ts';
import { PART, put, putSqueezed, squeeze, take } from './pack.ts';

// How many Jira points the people of this site have booked in this hour. Storage can not add to a number, so of two
// functions that add at the same moment one would be lost. That is why a list is never changed here: every booking writes
// the whole list again under the next number, and a number can be written only once. Whoever comes second reads the list
// of the first one and tries the number after it, so nobody ever decides on an old sum.

const HOUR = 3_600_000;
/** A try that fails is a booking of somebody else that worked. */
const MOST_TRIES = 50;

/** By the id of a check: the person, and the points. */
type Booked = Readonly<Record<string, readonly [who: string, points: number]>>;

export interface Booking {
  id: string;
  /** The salted hash of a person. */
  who: string;
  points: number;
  /** How much of both sums must still be free. A new check has to fit as a whole. */
  free: number;
}
/** The sum that has no room left. */
export type Full = 'person' | 'site';

/** The hour is the one that Atlassian counts in. It starts at the top of an hour in UTC. The name holds it, so an old list is never in the way. */
async function change(kv: Kv, now: number, edit: (all: Booked) => Booked | Full | null): Promise<Full | null> {
  const hour = Math.floor(now / HOUR);
  const keep = { ttlMs: 2 * HOUR, now };
  const key = (n: number | 'last'): string => `points:${hour}:${n}`;
  let all: Booked = {};
  // A hint, so that nobody reads the lists from the first one on. It can be behind, and the loop goes on from there.
  let n = ((await take(kv, key('last'), now)) as number | undefined) ?? 1;
  for (let lost = 0; lost < MOST_TRIES; ) {
    const there = (await take(kv, key(n), now)) as Booked | undefined;
    if (there) {
      all = there;
      n += 1;
      continue;
    }
    const next = edit(all);
    if (next === null || typeof next === 'string') return next;
    // The write that picks the winner must fit in a single value, even on a site with many people.
    const text = squeeze(next);
    if (text.length > PART) return 'site';
    if (await putSqueezed(kv, key(n), text, { ...keep, once: true })) {
      await put(kv, key('last'), n, keep);
      return null;
    }
    lost += 1;
  }
  throw new Plain('Many checks start here right now. Try again in a minute.');
}

const sum = (all: Booked, who?: string): number => Object.values(all).reduce((points, [one, more]) => (who === undefined || one === who ? points + more : points), 0);

/** Adds points to what a check has booked. Gives null, or the sum that is full. Then nothing is booked. */
export const book = (kv: Kv, now: number, { id, who, points, free }: Booking, most: Record<Full, number>): Promise<Full | null> =>
  change(kv, now, (all) => {
    const one = who.slice(0, 16);
    if (sum(all, one) + free > most.person) return 'person';
    if (sum(all) + free > most.site) return 'site';
    return { ...all, [id]: [one, (all[id]?.[1] ?? 0) + points] };
  });

/** One place per start in the same UTC hour as the points. A failed scan gives only its own place back. */
export async function start(kv: Kv, now: number, who: string, kind: 'scans' | 'checks') {
  const prefix = `starts:${who}:${Math.floor(now / HOUR)}:${kind}:`;
  // The hint is only for speed. A failed or concurrent call can leave a hole on either side of it.
  const hint = (await take(kv, prefix + 'next', now) as number | undefined) ?? 0;
  const keep = { now, ttlMs: 2 * HOUR };
  for (let n = 0; n < 60; n++) {
    const slot = (hint + n) % 60;
    const key = prefix + slot;
    if (await kv.get(key) || !await put(kv, key, true, { ...keep, once: true })) continue;
    return {
      keep: () => put(kv, prefix + 'next', slot + 1, keep),
      release: () => kv.delete(key),
    };
  }
  const minutes = Math.ceil((HOUR - now % HOUR) / 60_000);
  throw new Plain(`You have used your 60 ${kind} for this hour, so try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
}

/** Once a booking is settled, only the person's sum stays. A second settlement finds no booking. */
export async function settle(kv: Kv, now: number, id: string, points: number): Promise<void> {
  await change(kv, now, (all) => {
    const booked = all[id];
    if (!booked) return null;
    const next = { ...all };
    delete next[id];
    const key = 'sum:' + booked[0];
    if (points) next[key] = [booked[0], (all[key]?.[1] ?? 0) + points];
    return next;
  });
}
