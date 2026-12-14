import type { PanelCalls, PanelView } from '../deliver/panel.ts';
import { saidBy, wantsAccess } from '../../../ui/src/calls.ts';
import { ALLOW, FAILED, WRONG_CHECK, WRONG_COMMIT } from './words.ts';

// What the panel does, without anything that draws. Every step ends in a screen, also when a call fails.

export type Calls = PanelCalls;

export type Screen =
  | { at: 'loading' }
  /** No answer from our backend. `say` is its own sentence when it sent one that a person can read. */
  | { at: 'failed'; say: string }
  | {
      at: 'view';
      view: PanelView;
      /** The close that the backend offers after it checked the commit. `preview` is its exact line. */
      closing?: { closeId: string; preview: string };
      /** Why the last press did nothing. */
      wrong?: string;
      /** What the backend said after the close. */
      said?: string;
    };

const failed = (error: unknown): string => (wantsAccess(error) ? ALLOW : saidBy(error) ?? FAILED);

export async function load(calls: Calls): Promise<Screen> {
  try {
    return { at: 'view', view: await calls.panel({}) };
  } catch (error) {
    return { at: 'failed', say: failed(error) };
  }
}

/** Asks the backend to compare the shipped commit with the new check. Nothing in Jira changes here. */
export async function check(calls: Calls, view: PanelView, typed: { commit: string; proofId: string }): Promise<Screen> {
  if (view.is !== 'ours' || view.next.step !== 'check') return { at: 'view', view };
  const commit = typed.commit.trim().toLowerCase();
  const proofId = typed.proofId.trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(commit)) return { at: 'view', view, wrong: WRONG_COMMIT };
  if (!/^[a-f0-9-]{36}$/.test(proofId)) return { at: 'view', view, wrong: WRONG_CHECK };
  try {
    const { closeId, preview } = await calls.checkShipped({ openId: view.next.openId, proofId, commit });
    return { at: 'view', view, closing: { closeId, preview } };
  } catch (error) {
    return { at: 'view', view, wrong: failed(error) };
  }
}

/** Closes the item, then reads the panel again, so the screen shows what Jira says now. */
export async function close(calls: Calls, view: PanelView, closeId: string): Promise<Screen> {
  let said: string;
  try {
    said = (await calls.closeWork({ closeId })).say;
  } catch (error) {
    return { at: 'view', view, wrong: failed(error) };
  }
  const after = await load(calls);
  return after.at === 'view' ? { ...after, said } : { at: 'view', view, said };
}
