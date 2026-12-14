import { notBuilt } from '../not-built.ts';
import { daily, markSeen, page } from './daily.ts';
import { loadWatch, updateWatch } from './storage.ts';

/** Called by the page resolver after a person opens the watch. */
export async function getWatch() {
  return page(await loadWatch());
}

export async function markWatchSeen(id: string) {
  if (!(await loadWatch()).changes.some(change => change.id === id)) return false;
  return updateWatch(async state => markSeen(state, id) ? state : null);
}

/** The scheduled event identifies the installation. No Jira or account lookup. */
export async function watch(event: { context?: { cloudId?: string; moduleKey?: string } }) {
  if (!event.context?.cloudId || event.context.moduleKey !== 'daily-watch') {
    // The unconfigured entry point has no site on which to build a watch.
    console.warn(notBuilt('The daily watch').say);
    return;
  }
  const at = new Date().toISOString();
  try {
    const { fetch } = await import('@forge/api');
    await updateWatch(async state => (await daily(state, fetch, at)).state, at);
  } catch {
    console.warn('Daily watch busy or unavailable. Last read times are on the watch page.');
  }
}
