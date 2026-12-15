import { hashParts } from '../proof/hash.ts';
import { Plain } from '../plain.ts';
import { PROOF_MS } from '../store/index.ts';
import { put, take } from '../store/pack.ts';
import type { Delivery } from './work-item.ts';
import type { Mine, PullRecord } from './pull-calls.ts';
import { connect, type GitHub } from './github-app.ts';
import { findPull, head, verifyPull, type Pull, type Target } from './pull-git.ts';

export type Attempt = {
  target: Target; commit: string; patchSha256: string; at: number; proposalId: string; proofId: string; owner: string;
};

export const attemptId = (owner: string, project: string, patch: string) => hashParts([owner, project.toLowerCase(), patch]);
const key = (id: string) => 'pull:attempt:' + id;
const busy = () => new Plain('A request for this patch is in progress. Check again in a minute.');
/**
 * One is open already. When the person who asks opened it, it comes with its number and address, so the page can lead
 * there. An attempt is kept under its own person, so nobody gets this about the request of somebody else.
 */
export class OpenAlready extends Plain {
  readonly mine: Mine;
  constructor(mine: Mine) {
    super('This site already has an open pull request for this patch. Your patch file is ready.');
    this.mine = mine;
  }
}

// Attempts belong to one person. Only the final publication is shared across the install.
// A dead function cannot keep the lock. Its bucket is never reused after the full 25 second invocation.
export async function exclusive<T>({ kv, tools }: Delivery, patch: string, run: () => Promise<T>) {
  const now = tools.clock();
  const minute = Math.floor(now / 60_000);
  const prefix = 'pull:lock:' + patch + ':';
  if (!await put(kv, prefix + minute, true, { now, ttlMs: 60_000, once: true })) throw busy();
  try {
    if (await take(kv, prefix + (minute - 1), now) || Math.floor(tools.clock() / 60_000) !== minute) throw busy();
    return await run();
  } finally {
    await kv.delete(prefix + minute);
  }
}

export async function remember(env: Delivery, attempt: Attempt) {
  const { owner, target, patchSha256, proofId } = attempt;
  await put(env.kv, key(attemptId(owner, target.project, patchSha256)), attempt, { now: env.tools.clock(), ttlMs: PROOF_MS });
  await env.tools.store.saveOwn(owner, 'pull-attempt:' + proofId, attempt);
}

export async function previous(env: Delivery, git: GitHub, id: string, proposalId?: string) {
  const prior = await take(env.kv, key(id), env.tools.clock()) as Attempt | undefined;
  if (!prior) return;
  const tip = await head(git, prior.target.branch);
  const row = await findPull(git, prior.target, prior.commit);
  if (row && prior.proposalId === proposalId) return { prior, row };
  if (row?.state === 'open') throw new OpenAlready({ number: row.number, url: row.html_url, branch: prior.target.branch });
  if (!row && tip && tip !== prior.commit) throw new Plain('The repair branch changed. Review it on GitHub.');
  if (!row && tip && prior.proposalId === proposalId && env.tools.clock() - prior.at < 30_000) return { prior };
  if (!row && tip && env.tools.clock() - prior.at < 60_000) throw busy();
}

export async function savePull(env: Delivery, attempt: Attempt, row: Pull) {
  const { owner, proofId, target, commit, patchSha256, at } = attempt;
  const record: PullRecord = { number: row.number, url: row.html_url, branch: target.branch, commit, patchSha256, at };
  await env.tools.store.saveOwn(owner, 'pull:' + proofId, { record, target });
  return record;
}

export async function savedPull(env: Delivery, owner: string, proofId: string) {
  return await env.tools.store.openOwn(owner, 'pull:' + proofId) as { record: PullRecord; target: Target } | undefined;
}

export async function currentPull(env: Delivery, owner: string, proofId: string) {
  let saved = await savedPull(env, owner, proofId);
  if (!saved) {
    const prior = await env.tools.store.openOwn(owner, 'pull-attempt:' + proofId) as Attempt | undefined;
    if (prior?.owner === owner && prior.proofId === proofId) {
      const git = await connect(prior.target.project);
      await head(git, prior.target.branch);
      const row = await findPull(git, prior.target, prior.commit);
      if (row) saved = { record: await savePull(env, prior, row), target: prior.target };
    }
  }
  if (!saved) throw new Plain('No pull request saved for this check.');
  const row = await readSaved(saved);
  const state = row.merged ? 'merged' : row.state === 'open' ? 'open' : 'closed';
  return { ...saved.record, state } as const;
}

async function readSaved({ record, target }: { record: PullRecord; target: Target }) {
  const git = await connect(target.project);
  const row = verifyPull(git, await git.get<Pull>('/pulls/' + record.number), target, record.commit, record.number);
  if (row.html_url !== record.url || typeof row.merged !== 'boolean') throw new Plain('Could not check the pull request.');
  return row;
}

/** Only a hint. An open request can have a test merge SHA too. */
export async function mergeCommitOf(env: Delivery, owner: string, proofId: string, patch: string, url: string) {
  try {
    const saved = await savedPull(env, owner, proofId);
    if (!saved || saved.record.patchSha256 !== patch ||
        ('https://github.com/' + saved.target.project).toLowerCase() !== url.toLowerCase()) return;
    const row = await readSaved(saved);
    const sha = row.merge_commit_sha;
    if (row.state === 'closed' && row.merged && row.head.sha === saved.record.commit &&
        typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha)) return sha;
  } catch {
    // GitHub may be unavailable. The person can still enter a commit for the full check.
    return;
  }
}
