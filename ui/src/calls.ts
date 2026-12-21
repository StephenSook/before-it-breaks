// How the page asks the backend. Every call goes through `ask`, so no call can wait for ever,
// and Jira's request for access is never mistaken for a failure.
import type { PageCalls } from '@bib/contracts';
import type { PullCalls } from '../../app/src/deliver/pull-calls.ts';
import type { WorkCalls } from '../../app/src/deliver/work-calls.ts';
import type { Sent } from '../../app/src/proof/sent.ts';

/** A Forge step can die with no reply. After this long the page ends the wait itself. */
export const NO_REPLY_MS = 30_000;
/** After this long the page says that it is still working. */
export const SLOW_MS = 10_000;

export interface Timers {
  now(): number;
  set(run: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

/** `says` is the sentence our backend sent with a failure, when it sent one that a person can read. */
export type Asked<T> = { ok: true; value: T } | { ok: false; why: 'allow' | 'no-reply' | 'failed'; says?: string };

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * True when Jira wants the person to allow the app first. Forge then shows its own "Allow access" button.
 * This is never a failed read and never NOT PROVEN.
 */
export function wantsAccess(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return text(error).includes('NEEDS_AUTHENTICATION_ERR');
  const { name, code, message } = error as Record<string, unknown>;
  return [name, code, message].some((part) => text(part).includes('NEEDS_AUTHENTICATION_ERR'));
}

/**
 * The sentence that came with a failure. Our backend sends plain sentences. Anything else, such as a bare code,
 * a line of a program or page code, is not for a person, so it is left out and the page says its own line. In a real Jira,
 * Forge puts its own words before every sentence (seen on 14 December 2026).
 */
export function saidBy(error: unknown): string | undefined {
  const message = text(typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : error).replace(/^There was an error invoking the function - /, '').trim();
  return /^\p{Lu}[^\n<>{}]{10,200}[.?!]$/u.test(message) ? message : undefined;
}

const failed = (error: unknown): Extract<Asked<never>, { ok: false }> => {
  if (wantsAccess(error)) return { ok: false, why: 'allow' };
  const says = saidBy(error);
  return says === undefined ? { ok: false, why: 'failed' } : { ok: false, why: 'failed', says };
};

/** Runs one call and always comes back: with the answer, with Jira's request for access, with no reply, or with a failure. */
export function ask<T>(start: () => Promise<T>, timers: Timers, limitMs = NO_REPLY_MS): Promise<Asked<T>> {
  return new Promise((resolve) => {
    const limit = timers.set(() => resolve({ ok: false, why: 'no-reply' }), limitMs);
    const done = (answer: Asked<T>): void => {
      timers.clear(limit);
      resolve(answer);
    };
    let waiting: Promise<T>;
    try {
      waiting = start();
    } catch (error) {
      return done(failed(error));
    }
    waiting.then(
      (value) => done({ ok: true, value }),
      (error: unknown) => done(failed(error)),
    );
  });
}

const NAMES = {
  listRepositories: true,
  scanRepository: true,
  startScan: true,
  getRepair: true,
  bestInput: true,
  startProof: true,
  runStep: true,
  walkStep: true,
  finishProof: true,
  makePractice: true,
  removePractice: true,
  getPatch: true,
  listSpaces: true,
  pendingWork: true,
  receiptItems: true,
  reviewWork: true,
  proposeWork: true,
  approveWork: true,
  rejectWork: true,
  openWork: true,
  checkShipped: true,
  closeWork: true,
  previewPull: true,
  openPull: true,
  pullState: true,
  practiceSpaces: true,
  workSpaces: true,
  getWatch: true,
  markWatchSeen: true,
  quietFilters: true,
  countFilter: true,
} satisfies Record<keyof Backend, true>;

/** Where the answers of a check come from. Only `live` is a question to Jira, and only a live check can prove anything. */
export type Origin = 'live' | 'recorded' | 'simulated';

export interface Space {
  projectId: string;
  name: string;
  board: string;
  /** What the board's list holds before anything is added. */
  items: number;
}

/** What our backend gives and takes beyond the shared types. It moves there as soon as they can change. */
/** One wrong repair that a person can put into our own sample, to see whether a live check catches it. */
export type Plant = 'lost-row' | 'page-length' | 'other-board' | 'parent-null';

export interface More {
  startProof: { origin?: Origin };
  /** A check of a repair that was broken on purpose says so with every answer. It is never signed. */
  planted: { planted?: Plant };
  /** `sunset` is the day that this person's own Jira sent with the old answer, when it sent one. */
  /** `sent` is what Jira sent for the call of an old or a new read: names, numbers and headers, no text of an item. */
  /** `picked` names the place the app or the person picked, with the key when Jira gave one. */
  runStep: { sunset?: string; sent?: Sent; picked?: { position: number; key?: string } };
  finishProof: { before?: { receipt: string; result: 'SAME' | 'DIFFERENT'; madeAt: number } };
  makePractice: { pending?: boolean; retryMs?: number; before?: number; seen?: Record<'old' | 'new' | 'count' | 'walk', number | null> | null; stop?: string };
  removePractice: { again?: boolean; stop?: string };
  practiceSpaces: { spaces: Space[]; why?: string; mine?: { batchId: string; projectId: string; name: string; made: number; ready: boolean; closing: boolean } };
}

/** One thing that Atlassian's own pages said differently from the day before. */
export interface Change {
  id: string;
  /** The call or the notice it is about. */
  key: string;
  source: string;
  kind: string;
  before: { date: string | null; words: string } | null;
  after: { date: string | null; words: string } | null;
  words: string;
  url: string;
  observedAt: string;
  status: 'waits for a person' | 'seen';
}

/** What the daily read holds: every change it saw, and when each page was last read. */
export interface Watch {
  changes: Change[];
  /** Waiting changes the backend still holds beyond this page. */
  more?: number;
  dropped?: number;
  /** Since when nothing is new: the day of the newest change, or of our first look at Atlassian's lists. */
  since?: string | null;
  sources: { name: string; lastRead: string; failedAt: string | null; stale: boolean }[];
}

/** One count of a saved filter: what Jira's approximate count said, and when. */
export interface Counted {
  count: number;
  at: string;
}

/** A saved filter that a change at Atlassian reaches. Its query never comes to the page. */
export interface FilterHit {
  id: string;
  name: string;
  /** The names of Atlassian's notices that reach it, such as `CHANGE-3652`. */
  changes: string[];
  own: boolean;
  /** The first count that our app still holds and the newest one. Empty until the person counts. */
  counts: Counted[];
}

/** What our backend read of a person's saved filters. */
export interface SavedFilters {
  read: number;
  /** How many it did not read. Null when Jira did not say how many there are. */
  notRead: number | null;
  /** Own filters first, then favourites, then the ones used last. */
  hits: FilterHit[];
}

/** A space that can take a work item, by Jira's own number, name and key. */
export interface Target {
  id: string;
  name: string;
  key: string;
}

export type Backend = PageCalls & Partial<PullCalls & Pick<WorkCalls, 'receiptItems'>> & {
  /**
   * Where a work item can go. With `boardId`: the space of that board as `home`, when this person can make a work item
   * there. With `search`: the spaces that take one, with every service desk after the others. It only reads.
   */
  workSpaces?(input: { boardId: string; dated?: boolean } | { search: string }): Promise<{ home: Target | null; spaces: Target[] }>;
  /** The daily read of Atlassian's pages. It only gives what our app has saved. */
  getWatch?(input: Record<string, never>): Promise<Watch>;
  /** A person has seen this change. True when it was marked. */
  markWatchSeen?(input: { id: string }): Promise<boolean>;
  /** The person's saved filters that a change at Atlassian reaches. It only reads, as the person. */
  quietFilters?(input: Record<string, never>): Promise<SavedFilters>;
  /** Asks Jira how many work items one of those filters finds now. Our app keeps the number for 90 days. */
  countFilter?(input: { id: string }): Promise<{ id: string; counts: Counted[] }>;
  /** The spaces that can take practice items. It only reads, so a person sees them before the press. */
  practiceSpaces?(input: { projectId?: string; mineOnly?: boolean }): Promise<More['practiceSpaces']>;
};

type Invoke = (name: string, input: Record<string, unknown>) => Promise<unknown>;

/** The real backend: each call is one Forge function with the same name. */
export function bridgeCalls(invoke: Invoke): Backend {
  const calls: Record<string, (input: Record<string, unknown>) => Promise<unknown>> = {};
  for (const name of Object.keys(NAMES)) calls[name] = (input) => invoke(name, input);
  return calls as unknown as Backend;
}
