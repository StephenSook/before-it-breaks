import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import samplePackage from '../../../sample/package.json' with { type: 'json' };
import { isCode } from '../../../ui/src/sendable.ts';
import { loadRepo } from '../input/index.ts';
import { wantsAccess } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import { ownerOf } from '../proof/check.ts';
import { filesSha256, hashParts, newestName } from '../proof/hash.ts';
import { ANSWER_MS, PROOF_MS } from '../store/index.ts';
import { lock, put, take } from '../store/pack.ts';
import { historyOf, who } from './history.ts';
import { issue, issueKey, read, uncertain, writeReceiptProperty } from './jira.ts';
import { sampleRepo } from './pull-check.ts';
import { invalid, just, PREVIEW_MS, type Delivery, type Saved } from './work-item.ts';

type Status = { id: string; statusCategory: { key: string } };
type Ticket = { key: string; fields: { status: Status; project: { id: string }; updated?: string } };
type Opened = { key: string; actor: string; at: number; version: string };
type Check = { openId: string; proofId: string; commit: string };
type Asked = Omit<Check, 'proofId'> & { proofId?: string };
const again = () => new Plain('Open the work item and check the shipped commit again.');
const id = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw invalid();
  return value;
};

async function item(env: Delivery, key: unknown) {
  if (typeof key !== 'string' || !issueKey.test(key)) throw again();
  const { tools, kv, person } = env;
  const now = tools.clock();
  const salt = await tools.store.salt();
  const op = await take(kv, 'work:item:' + key, now);
  const saved = await take(kv, 'work:done:' + op, now) as Saved | undefined;
  if (!saved || saved.key !== key || saved.owner !== ownerOf(salt, person)) throw again();
  const current = await read<Ticket>(tools, issue + '/' + key + '?fields=project,status,updated');
  if (current.key !== key || current.fields.project.id !== saved.projectId) throw again();
  return { saved, actor: who(salt, person), current, done: current.fields.status.statusCategory.key === 'done' };
}

// Older sample items also carry the sample flag, even though they have no saved URL.
export function sourceOf({ revision }: Saved['binding']) {
  return revision.sample ? 'https://github.com/' + sampleRepo : revision.url;
}

export function closeGuidance(binding: Saved['binding']) {
  return 'agent' in binding || !sourceOf(binding) || !binding.after
    ? "Close it in Jira yourself. We can't check this one."
    : !binding.target || !binding.args ? 'Run a check of this call on the page first' : undefined;
}

export async function openWork(env: Delivery, raw: unknown) {
  const { saved, actor, current, done } = await item(env, just(raw, ['key']).key);
  const { key, approvedAt, binding } = saved;
  const now = env.tools.clock();
  const closed = await take(env.kv, 'work:closed:' + key, now) as { proofId: string; commit: string; updated?: string } | undefined;
  const checked = done && !!closed?.updated && closed.updated === current.fields.updated;
  const guidance = closeGuidance(binding);
  const openId = !done && !guidance ? randomUUID() : undefined;
  if (openId) {
    const record: Opened = { key, actor, at: now, version: env.version };
    if (!await put(env.kv, 'work:open:' + openId, record, { now, ttlMs: ANSWER_MS, once: true })) throw again();
  }
  return {
    key, approvedAt, checked,
    ...('agent' in binding ? { ...binding.agent, approvedBy: env.person.account, forAccount: env.person.account } :
      binding.proofId ? { originalProofId: binding.proofId } : {}),
    ...(checked ? { proofId: closed.proofId, commit: closed.commit } : {}),
    ...(openId ? { openId } : {}),
    say: checked ? 'Checked before closing.' : done ? 'Not checked since it was closed.' : guidance ?? 'Run a new check. Enter the commit you shipped.',
  };
}

/** The newest check of this repair that this person finished. `finishProof` keeps its id. */
async function newest({ tools }: Delivery, { owner, binding }: Saved): Promise<string> {
  if ('agent' in binding || !binding.args || !binding.patch) throw again();
  const kept = await tools.store.openOwn(owner, newestName({ sourceSha256: binding.source, patchSha256: binding.patch, argsSha256: binding.args })) as { proofId?: unknown } | undefined;
  if (typeof kept?.proofId !== 'string' || kept.proofId === binding.proofId) throw new Plain('Run a new check on the page first.');
  return id(kept.proofId);
}

async function check(env: Delivery, asked: Asked, fetchCommit: boolean) {
  const { tools, kv } = env;
  const opened = await take(kv, 'work:open:' + asked.openId, tools.clock()) as Opened | undefined;
  if (!opened || opened.version !== env.version) throw again();
  const { saved, current, actor, done } = await item(env, opened.key);
  const { key, binding } = saved;
  const input: Check = { ...asked, proofId: asked.proofId ?? await newest(env, saved) };
  const url = sourceOf(binding);
  if (actor !== opened.actor || done || 'agent' in binding || !binding.after || !url || binding.proofId === input.proofId) throw again();
  const history = await historyOf(env, input.proofId);
  if (!history || history.running || history.proof.origin !== 'live' || history.proof.planted || history.proof.madeAt < opened.at || history.summary.at < history.proof.madeAt ||
      history.summary.result !== 'SAME' || history.summary.scope !== 'code' || history.summary.cautions.includes('asked-as-you-not-as-the-app')) throw again();
  const { proof, target } = history;
  if (!binding.target || !binding.args || target !== binding.target || proof.pins.argsSha256 !== binding.args ||
      proof.pins.sourceSha256 !== binding.source || proof.callId !== binding.callId || proof.pins.patchSha256 !== binding.patch ||
      proof.level !== binding.level || proof.facts.call.entryId !== binding.entryId) throw again();
  // The person names the deployed commit. The check proves only the exact files at that immutable commit.
  if (fetchCommit) {
    const shipped = await (env.repo ?? loadRepo)(url, input.commit);
    if (shipped.commit !== input.commit || shipped.skipped.some(file => isCode(file.path))) throw again();
    let files = shipped.files;
    if (binding.revision.sample) {
      // The built-in scan has the manifest and source only. Check the public package separately.
      const settings = files.filter(file => file.path === 'package.json');
      if (settings.length !== 1 || !isDeepStrictEqual(JSON.parse(settings[0]!.text), samplePackage)) throw again();
      files = files.filter(file => file.path !== 'package.json');
    }
    if (filesSha256(files) !== binding.after || filesSha256(tools.engine.toJs(files)) !== proof.pins.newExecutedSha256) throw again();
    const report = tools.engine.scan(files);
    if (report.skipped.length || report.unreadable.length || report.calls.some(c => c.call.entryId === binding.entryId)) throw again();
  }
  const path = issue + '/' + key + '/transitions';
  const { transitions } = await read<{ transitions: { id: string; to: Status }[] }>(tools, path);
  const choices = transitions.filter(t => t.to.statusCategory.key === 'done' && /^\d+$/.test(t.id));
  if (choices.length !== 1) throw new Plain('Jira did not give one way to close this item.');
  const transition = choices[0]!;
  const body = JSON.stringify({ transition: { id: transition.id } });
  const seal = hashParts(['close', actor, env.version, JSON.stringify(input), JSON.stringify(saved), JSON.stringify(current.fields),
    JSON.stringify(history.summary), path, body, transition.to.id]);
  return { key, path, body, seal, input, target: transition.to.id, summary: history.summary };
}

export async function checkShipped(env: Delivery, raw: unknown) {
  const { openId, proofId, commit } = just(raw, ['openId', 'proofId', 'commit']);
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw new Plain('Enter the full commit you shipped.');
  const { key, seal, input } = await check(env, { openId: id(openId), commit, ...(proofId === undefined ? {} : { proofId: id(proofId) }) }, true);
  const closeId = randomUUID();
  const now = env.tools.clock();
  const until = now + PREVIEW_MS;
  if (!await put(env.kv, 'work:close:' + closeId, { input, seal, until }, { now, ttlMs: PREVIEW_MS, once: true })) throw again();
  return { closeId, until, preview: 'Close ' + key + ' for commit ' + commit + '?' };
}

export async function closeWork(env: Delivery, raw: unknown) {
  const closeId = id(just(raw, ['closeId']).closeId);
  const { kv, tools } = env;
  const draft = await take(kv, 'work:close:' + closeId, tools.clock()) as { input: Check; seal: string; until: number } | undefined;
  if (!draft) throw again();
  const now = tools.clock();
  const opened = await take(kv, 'work:open:' + draft.input.openId, now) as Opened | undefined;
  if (!opened || opened.actor !== who(await tools.store.salt(), env.person)) throw again();
  // Serialize the live status check as well as the write. The lease outlasts the page invocation.
  const handBack = await lock(kv, 'work:closing:' + opened.key, { now, ttlMs: 30_000 });
  if (!handBack) throw new Plain('Closing is in progress. Check again in a minute.');
  try {
    const used = 'work:used-close:' + draft.input.proofId;
    if (await take(kv, used, now) === closeId) {
      const { done } = await item(env, opened.key);
      return { key: opened.key, say: done ? 'Jira shows Done.' : 'Jira shows this item is open. Run a new check.' };
    }
    const checked = await check(env, draft.input, false);
    if (checked.seal !== draft.seal || tools.clock() >= draft.until ||
        !await put(kv, used, closeId, { now, ttlMs: PROOF_MS, once: true })) throw again();
    // Jira reads the property when it validates the transition to Done.
    const note = await writeReceiptProperty(tools, checked.key, checked.summary);
    const result = await transition(env, draft.input, checked);
    return { ...result, say: result.say + note };
  } finally {
    await handBack();
  }
}

async function transition(env: Delivery, input: Check, { key, body, path, target }: Awaited<ReturnType<typeof check>>) {
  const { tools, kv } = env;
  let sent = false;
  try {
    const reply = await tools.ask({ method: 'POST', body, path });
    sent = true;
    const { current, done } = await item(env, key);
    if (reply.status !== 204) return { key, say: uncertain };
    if (!done || current.fields.status.id !== target) return { key, say: 'Saved but different: status.' };
    await put(kv, 'work:closed:' + key, { ...input, updated: current.fields.updated }, { now: tools.clock(), ttlMs: PROOF_MS });
    return { key, say: 'Saved as approved.' };
  } catch (error) {
    if (wantsAccess(error)) {
      if (!sent) await kv.delete('work:used-close:' + input.proofId);
      throw error;
    }
    return { key, say: uncertain };
  }
}
