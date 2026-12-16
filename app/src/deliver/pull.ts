import { randomBytes, randomUUID } from 'node:crypto';
import { wantsAccess } from '../jira/ask.ts';
import { pendingPull } from '../mcp/pending.ts';
import { Plain } from '../plain.ts';
import { ownerOf } from '../proof/check.ts';
import { hashParts } from '../proof/hash.ts';
import { callIdIn, levelIn, proofIdIn, scanIdIn } from '../resolvers/edge.ts';
import { PROOF_MS } from '../store/index.ts';
import { put, take } from '../store/pack.ts';
import type { Patch, Preview, PullCalls, Selection } from './pull-calls.ts';
import { checkedPatch, destination, moved, type Checked } from './pull-check.ts';
import { available, createBranch, head, inspect, publish, stage, type Target } from './pull-git.ts';
import { attemptId, currentPull, exclusive, OpenAlready, previous, remember, savePull } from './pull-record.ts';
import { just, PREVIEW_MS, type Delivery } from './work-item.ts';

type Draft = { input: Selection; owner: string; until: number; branch: string; parent: string; seal: string };
const expired = () => new Plain('Check the full patch and branch again before approving.');
function refuse(error: unknown, patch?: Patch) {
  if (wantsAccess(error)) throw error;
  const refused = error instanceof Plain ? error.message : 'Could not confirm the pull request. Check GitHub before trying again.';
  return { refused, ...(patch ? { patch } : {}), ...(error instanceof OpenAlready ? { mine: error.mine } : {}) };
}

const seal = (env: Delivery, salt: string, proposalId: string, draft: Omit<Draft, 'seal'>, target: Target, change: Checked) =>
  hashParts(['pull', proposalId, ownerOf(salt, env.person), env.version, JSON.stringify(draft), JSON.stringify(target),
    change.title, change.body, change.patch.patchSha256, JSON.stringify(change.revision)]);

export async function previewPull(env: Delivery, raw: unknown): Promise<Preview> {
  let patch: Patch | undefined;
  try {
    const value = just(raw, ['scanId', 'callId', 'proofId', 'level', 'requestId']);
    const { requestId } = value;
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId))) throw expired();
    const input = {
      scanId: scanIdIn(value), callId: callIdIn(value), proofId: proofIdIn(value),
      ...(value.level !== undefined ? { level: levelIn(value) } : {}),
      ...(requestId ? { requestId } : {}),
    };
    const salt = await env.tools.store.salt();
    if (requestId && !await pendingPull(env, salt, input)) throw expired();
    const change = await checkedPatch(env, salt, input);
    patch = change.patch;
    const dest = await destination(env, change);
    const branch = 'bib/' + patch.patchSha256.slice(0, 12) + '-' + randomBytes(2).toString('hex');
    const { target, git } = await inspect(dest, change, branch);
    await previous(env, git, attemptId(ownerOf(salt, env.person), target.project, patch.patchSha256));
    await available(git, dest.sample, change.marker);
    if (await head(git, branch)) throw expired();
    const proposalId = randomUUID();
    const now = env.tools.clock();
    const until = now + PREVIEW_MS;
    const details = { input, owner: ownerOf(salt, env.person), until, branch, parent: target.parent };
    const draft: Draft = { ...details, seal: seal(env, salt, proposalId, details, target, change) };
    if (!await put(env.kv, 'pull:draft:' + proposalId, draft, { now, ttlMs: PREVIEW_MS, once: true })) throw expired();
    const preview = [target.project, target.base + ' at ' + target.parent, branch, change.title, change.body, patch.note, patch.diff].join('\n');
    return { proposalId, preview, until, branch, repo: target.project, base: target.base, patch, say: 'Check the full patch and branch before you approve.' };
  } catch (error) {
    const result = refuse(error, patch);
    return { ...result, say: result.refused };
  }
}

export async function openPull(env: Delivery, raw: unknown): ReturnType<PullCalls['openPull']> {
  const deadline = Date.now() + 25_000;
  let patch: Patch | undefined;
  try {
    const { proposalId, patchSha256 } = just(raw, ['proposalId', 'patchSha256']);
    if (typeof proposalId !== 'string' || !/^[a-f0-9-]{36}$/.test(proposalId)) throw expired();
    const salt = await env.tools.store.salt();
    const saved = await take(env.kv, 'pull:draft:' + proposalId, env.tools.clock()) as Draft | undefined;
    if (!saved || saved.owner !== ownerOf(salt, env.person)) throw expired();
    const { seal: expected, ...draft } = saved;
    const { input, branch, until } = draft;
    const change = await checkedPatch(env, salt, input);
    patch = change.patch;
    if (patch.patchSha256 !== patchSha256) throw expired();
    const ready = await inspect(await destination(env, change), change, branch);
    if (ready.target.parent !== draft.parent) throw moved();
    if (expected !== seal(env, salt, proposalId, draft, ready.target, change)) throw expired();
    const checkTime = () => { if (env.tools.clock() >= until) throw expired(); };
    const id = attemptId(draft.owner, ready.target.project, patchSha256);
    return await exclusive(env, id, async () => {
      const { git, target } = ready;
      const found = await previous(env, git, id, proposalId);
      if (found?.row) return savePull(env, found.prior, found.row);
      await available(git, ready.sample, change.marker);
      checkTime();
      const now = env.tools.clock();
      let attempt = found?.prior;
      if (!attempt) {
        if (await head(git, branch)) throw new Plain('That branch already exists. Open a new preview.');
        if (input.requestId) {
          if (!await pendingPull(env, salt, input)) throw expired();
          if (!await put(env.kv, 'work:decision:' + input.requestId + ':0', { action: 'approve', at: now },
            { now, ttlMs: PROOF_MS, once: true })) throw expired();
        }
        if (!await put(env.kv, 'pull:used:' + proposalId, true, { now, ttlMs: PROOF_MS, once: true })) throw expired();
        checkTime();
        const commit = await stage(ready, change.title);
        attempt = { target, commit, patchSha256, at: now, proposalId, proofId: input.proofId, owner: draft.owner };
        await remember(env, attempt);
        await createBranch(ready, commit, checkTime);
      }
      // A reply can disappear after either POST. Resume an interrupted ref, never send either POST twice.
      const { commit } = attempt;
      const pull = await exclusive(env, attemptId(salt, target.project, patchSha256), async () => {
        await available(git, ready.sample, change.marker);
        return publish(ready, commit, change, deadline, async () => {
          checkTime();
          if (!await put(env.kv, 'pull:posted:' + proposalId, true, { now, ttlMs: PROOF_MS, once: true })) throw expired();
        });
      });
      return savePull(env, attempt, pull);
    });
  } catch (error) {
    return refuse(error, patch);
  }
}

export async function pullState(env: Delivery, raw: unknown): ReturnType<PullCalls['pullState']> {
  try {
    const id = proofIdIn(just(raw, ['proofId']));
    return await currentPull(env, ownerOf(await env.tools.store.salt(), env.person), id);
  } catch (error) {
    return refuse(error);
  }
}
