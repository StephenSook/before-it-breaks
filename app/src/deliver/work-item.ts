import { randomUUID } from 'node:crypto';
import type { Level, PageCalls } from '@bib/contracts';
import { atReplacement } from '../../../packages/catalogue/src/replacement.ts';
import { loadRepo } from '../input/index.ts';
import { wantsAccess } from '../jira/ask.ts';
import { retiring } from '../mcp/facts.ts';
import { pendingCall } from '../mcp/pending.ts';
import { Plain } from '../plain.ts';
import { callVersions, oneCallOf } from '../proof/call-only.ts';
import { openScan, outOfDate, ownerOf, type Person, type Tools } from '../proof/check.ts';
import { filesSha256, hashParts } from '../proof/hash.ts';
import { knownEntry } from '../proof/moved.ts';
import { pullRepair } from '../proof/pull-request.ts';
import { asInput, callIdIn, levelIn, proofIdIn, scanIdIn } from '../resolvers/edge.ts';
import { PROOF_MS, SCAN_MS } from '../store/index.ts';
import type { Kv } from '../store/kv.ts';
import { lock, put, take } from '../store/pack.ts';
import { changed, historyOf, who } from './history.ts';
import { itemDocument, previewText } from './document.ts';
import { addReceiptLink, receiptLinkOf, type Graph, type LinkNote, type ReceiptLink } from './graph.ts';
import { issue, issueKey, oneLine, read, refusedCreate, spaceDetails, taskType, uncertain, verify, writeReceiptProperty, type Fields } from './jira.ts';
import { patchFile, type Revision } from './patch.ts';
import { sampleRepo } from './pull-check.ts';
import type { WorkForm } from './work-calls.ts';
import { savedPull } from './pull-record.ts';

export interface Delivery {
  person: Person;
  tools: Tools;
  kv: Kv;
  version: string;
  repo?: typeof loadRepo;
  /** Teamwork Graph, read as the person. Only with it does an item with a receipt also get the receipt as a link. */
  graph?: Graph;
}

export const PREVIEW_MS = 15 * 60_000;
type ScanInput = Parameters<PageCalls['proposeWork']>[0];
type Review = Parameters<PageCalls['reviewWork']>[0];
type Input = ScanInput | Review;
export type Source = Revision & { url?: string; sample?: true; commit?: string; ref?: string };
export const invalid = () => new Plain('Open the preview again. Check the text and space before you approve.');
export function just(input: unknown, allowed: string[]) {
  const value = asInput(input);
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra !== undefined) throw new Plain('Remove the extra field ' + JSON.stringify(oneLine(extra).slice(0, 80)) + '.');
  return value;
}

export function space(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value)) throw new Plain('Pick a Jira space.');
  return value;
}

export async function saveRevision({ kv, tools }: Delivery, scanId: string, revision: Source) {
  await put(kv, 'work:source:' + scanId, revision, { now: tools.clock(), ttlMs: SCAN_MS, once: true });
}

export async function revisionOf({ kv, tools }: Delivery, scanId: string, source: string): Promise<Source> {
  return (await take(kv, 'work:source:' + scanId, tools.clock()) as Source | undefined) ?? { kind: 'snapshot', name: source.slice(0, 12) };
}

async function finding(env: Delivery, salt: string, input: ScanInput) {
  const { tools, person } = env;
  const { scanId, callId, proofId } = input;
  const { files, report, pull: compared } = await openScan(tools, salt, person, scanId);
  const facts = report.calls.find(c => c.id === callId);
  const entry = knownEntry(tools.catalogue, facts);
  if (!facts || !entry || /[\p{Cc}\p{Cf}]/u.test(facts.file)) throw changed();
  const history = proofId ? await historyOf(env, proofId) : undefined;
  if (proofId && !history) throw changed();
  if (history?.running) throw new Plain('Finish the check on the page first.');
  const proof = history?.proof;
  if (proof && proof.origin !== 'live') throw new Plain('This check was simulated. Run a live check first.');
  if (proof?.planted) throw new Plain('We broke this repair on purpose. Check the whole repair first.');
  const engine = tools.engine;
  const level = proof?.level ?? input.level ?? (!compared && 'offer' in engine && typeof engine.offer === 'function' ? engine.offer(files, callId)[0] as Level : undefined) ?? 'cheap';
  const repair = compared
    ? { kind: 'pull-request' as const, files: compared.files, recipe: 'pull-request', ...pullRepair(compared, facts) }
    : engine.repair(files, callId, level);
  const source = filesSha256(files);
  const revision: Source = compared ? { kind: 'commit', name: compared.baseSha } : await revisionOf(env, scanId, source);
  const patch = repair.kind === 'pull-request' ? { patchSha256: repair.patchSha256, addsPermission: false }
    : repair.kind === 'patched' ? patchFile(files, repair, { ...revision, name: oneLine(revision.name) }) : undefined;
  if (proof) {
    const { pins, args } = proof;
    if (proof.scanId !== scanId || proof.callId !== callId || input.level && input.level !== level ||
        pins.scope !== history?.summary.scope || !patch || repair.kind === 'refused') throw changed();
    // A call-only proof pins the generated functions. Approval still binds the app and its patch.
    const call = pins.scope === 'call' ? callVersions(oneCallOf(facts, entry), entry, args, level) : undefined;
    const now = { files: call?.source ?? files, patchSha256: call?.repair.patchSha256 ?? patch.patchSha256, args, who: who(salt, person) };
    if (outOfDate(proof, now) ||
        filesSha256(call?.old ?? engine.toJs(files)) !== pins.oldExecutedSha256 ||
        filesSha256(call?.new ?? engine.toJs(repair.files)) !== pins.newExecutedSha256) throw changed();
  }
  const repository = revision.sample ? 'https://github.com/' + sampleRepo : revision.url;
  const saved = proofId && patch ? await savedPull(env, ownerOf(salt, person), proofId) : undefined;
  const pull = saved && saved.record.patchSha256 === patch?.patchSha256 &&
    repository === 'https://github.com/' + saved.target.project &&
    saved.record.url === repository + '/pull/' + saved.record.number ? saved.record.url : undefined;
  const binding = {
    source, revision, level, patch: patch?.patchSha256, recipe: repair.kind === 'refused' ? repair.code : repair.recipe,
    after: repair.kind === 'refused' ? undefined : filesSha256(repair.files),
    target: history?.target, args: proof?.pins.argsSha256, proofId, callId, file: facts.file, entryId: entry.id,
    ...(atReplacement(facts, entry) && { moved: true }),
  };
  return {
    moved: binding.moved ? entry.replacement : undefined,
    entry, file: facts.file, line: facts.line, addsPermission: patch?.addsPermission ?? false, binding, board: history?.board,
    panel: !!(repository && binding.after && binding.target && binding.args),
    ...(compared && { pullRequest: compared.source }),
    ...(facts.call.family === 'confluence' && repair.kind === 'patched' && { notice: repair.diff.split('\n', 1)[0]! }),
    ...(repository && { repository }), ...(pull && { pull }), ...(history && { check: history }),
    ...(repair.kind === 'refused' ? { refusal: repair.code + ': ' + repair.message } : { approximate: repair.usesApproximate }),
  };
}

type ScanBinding = Awaited<ReturnType<typeof finding>>['binding'];
type AgentBinding = Pick<ScanBinding, 'source' | 'revision' | 'file' | 'entryId' | 'callId'> &
  { agent: { proposedBy: string; read: string } };

async function agentFinding(env: Delivery, salt: string, input: Review) {
  const call = await pendingCall(env, salt, input.requestId, input.index);
  const entry = call && retiring(call);
  if (!call || !entry) throw invalid();
  const { file, line, reads } = call;
  const source = hashParts(['facts', file, String(line), entry.id]);
  const agent = { proposedBy: 'Before It Breaks MCP (client name unknown)', read: reads.join(', ') || 'no fields reported' };
  const binding: AgentBinding = {
    source, revision: { kind: 'snapshot', name: source }, file, entryId: entry.id, callId: source, agent,
  };
  return { entry, moved: undefined, file, line, binding, reportedPath: call.path, addsPermission: false, board: undefined, panel: false };
}
export interface Saved {
  key: string;
  owner: string;
  binding: ScanBinding | AgentBinding;
  projectId: string;
  approvedAt: number;
  proposalId: string;
}

async function prepare(env: Delivery, salt: string, input: Input, proposalId?: string) {
  const { tools, person } = env;
  const data = 'requestId' in input ? await agentFinding(env, salt, input) : await finding(env, salt, input);
  const { projectId } = input;
  const { due, title, description } = itemDocument(data, tools.clock());
  const project = spaceDetails(await read(tools, '/rest/api/3/project/' + projectId));
  if (project.id !== projectId) throw invalid();
  const type = await taskType(tools, projectId, !!due);
  const fields: Fields = {
    project: { id: projectId }, issuetype: { id: type.id }, assignee: { id: person.account },
    ...(due ? { duedate: due } : {}),
    summary: title, description,
  };
  const { binding } = data;
  // One person has one item for a call in a space. What somebody else on this site has made is never looked at.
  const operation = hashParts(['work', salt, person.site, person.account, projectId, binding.revision.url ?? binding.source, binding.callId]);
  // The receipt also goes on the item as a link, so that Teamwork Graph holds it. The person sees that before approving.
  const summary = 'check' in data ? data.check?.summary : undefined;
  const { method, path } = data.moved ?? data.entry;
  const receipt = env.graph && summary?.receipt
    ? receiptLinkOf({ word: summary.word, method, path, planFor: data.moved ? null : data.entry.planFor, url: summary.receipt })
    : undefined;
  const link: ReceiptLink | undefined = receipt && await createsItem(env, operation, proposalId) ? receipt : undefined;
  const form: WorkForm = {
    space: project,
    warning: 'proofId' in input && input.proofId ? await warning(tools, data.board, projectId) : null,
    destination: 'Space ' + project.name + ' (' + project.key + '). ' + oneLine(type.name) + '. Assigned to you. ' +
      (due ? 'Due ' + due + ' UTC.' : 'No due date.') + (link ? ' Adds the receipt to the item as a link.' : ''),
    title, description,
  };
  // Bind approval to the exact path. Different boards share a catalogue entry and the same text in Jira.
  const reportedPath = 'reportedPath' in data ? data.reportedPath : undefined;
  return { fields, form, preview: previewText(form), body: JSON.stringify({ fields }), operation, binding, reportedPath, summary, ...(link ? { link } : {}) };
}

/**
 * Whether approving makes a new item. Only a new item gets the receipt as a link: an item that this call already has
 * keeps what it has. One that was deleted is made again, with the receipt of the check that is approved now. Without a
 * clear answer from Jira, nothing is promised.
 */
async function createsItem({ kv, tools }: Delivery, operation: string, proposalId?: string): Promise<boolean> {
  const done = await take(kv, 'work:done:' + operation, tools.clock()) as Saved | undefined;
  // A retry must check the same preview, including the link this proposal offered to add.
  if (!done || done.proposalId === proposalId) return true;
  try {
    return (await tools.ask({ method: 'GET', path: issue + '/' + done.key + '?fields=project' })).status === 404;
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return false;
  }
}

type Prepared = Awaited<ReturnType<typeof prepare>>;
type Proposal = { input: Input; owner: string; until: number; seal: string };
const seal = (env: Delivery, salt: string, id: string, until: number, input: Input, item: Prepared) =>
  hashParts(['create', id, String(until), ownerOf(salt, env.person), env.version, JSON.stringify(input), JSON.stringify(item)]);

async function warning(tools: Tools, board: string | undefined, projectId: string) {
  if (board) {
    try {
      const where = await read<{ location?: { projectId?: number } }>(tools, '/rest/agile/1.0/board/' + board);
      if (String(where.location?.projectId) === projectId) return 'You just counted this space. Its count may change.';
    } catch (error) {
      if (wantsAccess(error)) throw error;
    }
  }
  return 'If this space feeds the board you counted, its count may change.';
}

export async function proposeWork(env: Delivery, raw: unknown) {
  const value = just(raw, ['scanId', 'callId', 'proofId', 'projectId', 'level']);
  const input: ScanInput = {
    scanId: scanIdIn(value), callId: callIdIn(value), projectId: space(value.projectId),
    ...(value.proofId !== undefined ? { proofId: proofIdIn(value) } : {}),
    ...(value.level !== undefined ? { level: levelIn(value) } : {}),
  };
  return previewWork(env, input);
}

export async function reviewWork(env: Delivery, raw: unknown) {
  const { requestId, index, projectId } = just(raw, ['requestId', 'index', 'projectId']);
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) ||
      typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= 32) throw invalid();
  return previewWork(env, { requestId, index, projectId: space(projectId) });
}

const decisionId = (input: Input, id: string) => 'requestId' in input ? input.requestId + ':' + input.index : id;

async function previewWork(env: Delivery, input: Input) {
  const salt = await env.tools.store.salt();
  if ('requestId' in input && await env.kv.get('work:decision:' + decisionId(input, ''))) throw invalid();
  const item = await prepare(env, salt, input);
  const now = env.tools.clock();
  const until = now + PREVIEW_MS;
  const proposalId = randomUUID();
  const proposal: Proposal = { input, owner: ownerOf(salt, env.person), until, seal: seal(env, salt, proposalId, until, input, item) };
  if (!await put(env.kv, 'work:draft:' + proposalId, proposal, { ttlMs: PREVIEW_MS, now, once: true })) throw invalid();
  return { proposalId, preview: item.preview, form: item.form, until };
}

async function open(env: Delivery, raw: unknown) {
  const { proposalId } = just(raw, ['proposalId']);
  if (typeof proposalId !== 'string' || !/^[a-f0-9-]{36}$/.test(proposalId)) throw invalid();
  const salt = await env.kv.get('salt');
  const draft = await take(env.kv, 'work:draft:' + proposalId, env.tools.clock()) as Proposal | undefined;
  if (!draft || typeof salt !== 'string' || draft.owner !== ownerOf(salt, env.person)) throw invalid();
  return { draft, proposalId, salt };
}

async function consume(env: Delivery, id: string, until: number, action: 'approve' | 'reject') {
  const now = env.tools.clock();
  if (until <= now || !await put(env.kv, 'work:decision:' + id, { action, at: now }, { now, ttlMs: PROOF_MS, once: true })) throw invalid();
}

export async function rejectWork(env: Delivery, raw: unknown) {
  const { draft, proposalId } = await open(env, raw);
  await consume(env, decisionId(draft.input, proposalId), draft.until, 'reject');
  return { rejected: true as const };
}

/** Longer than any function of ours lives. A press after one that died waits at most twice this. */
const lease = 30_000;
const busy = 'Work is in progress. Check again in a minute.';

async function send(env: Delivery, id: string, draft: Proposal, item: Prepared) {
  const { kv, tools } = env;
  const { operation, fields } = item;
  const now = tools.clock();
  const keep = { now, ttlMs: PROOF_MS };
  // A storage reply can also get lost. Writing the same note twice does no harm.
  const save = async (name: string, value: Saved | string | LinkNote) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await put(kv, name, value, keep);
        return true;
      } catch { /* Retry storage only. Jira already made the item. */ }
    }
    return false;
  };
  // Only on an item that this approval made, after Jira made it. The panel later compares what the graph holds with the
  // note. Gives the words to add to what the person is told.
  const addLink = async (key: string, link: ReceiptLink) => {
    const outcome = await addReceiptLink(tools, key, link);
    if (outcome === 'added') {
      // With its time, so that the panel says "yet" only while the link is new. Without the note the panel can not check it.
      if (await save('work:link:' + key, { ...link, at: tools.clock() })) return '';
      return ' The receipt link was added, but the app could not record it to check it later.';
    }
    return outcome === 'unknown' ? ' The receipt link may not have been added.' : ' The receipt link was not added.';
  };
  const doneKey = 'work:done:' + operation;
  const done = await take(kv, doneKey, now) as Saved | undefined;
  // Only the proposal that created the item can recover its key after a lost reply.
  if (done?.proposalId === id && done.owner === draft.owner) return { key: done.key, say: done.key + ' already covers this call.' };
  await consume(env, id, draft.until, 'approve');
  if ('requestId' in draft.input) await consume(env, decisionId(draft.input, id), draft.until, 'approve');
  if (done) {
    const earlier = await tools.ask({ method: 'GET', path: issue + '/' + done.key + '?fields=project' });
    if (earlier.status === 200) {
      // An item that moved to another space has a new key there. It keeps what it has: no link is written here.
      const { key } = JSON.parse(earlier.body) as { key?: unknown };
      if (typeof key !== 'string' || !issueKey.test(key)) throw new Plain(uncertain);
      return { key, say: key + ' already covers this call.' };
    }
    if (earlier.status !== 404) throw new Plain(uncertain);
  }
  // Only one function at a time goes on from here, so it can write over what an item left behind that is gone or over.
  // After a success nobody hands this back: whoever looked for an earlier item before it was made must not get in.
  const handBack = await lock(kv, 'work:claim:' + operation, { now, ttlMs: lease });
  if (!handBack) throw new Plain(busy);
  // Separate the short claim from a durable fence at dispatch:
  // after a timeout with no returned key, Jira may have saved the item. Never repeat that POST.
  const sent = 'work:sent:' + operation;
  const prior = await take(kv, sent, now) as { id: string } | undefined;
  if (prior && prior.id !== done?.proposalId) {
    await handBack();
    throw new Plain(uncertain);
  }
  const release = async (fenced: boolean) => {
    await handBack();
    if (fenced) await kv.delete(sent);
    if ('requestId' in draft.input) await kv.delete('work:decision:' + decisionId(draft.input, id));
  };
  const { body } = item;
  const approvedAt = tools.clock();
  if (draft.until <= approvedAt || approvedAt >= now + lease) {
    await release(false);
    throw invalid();
  }
  await put(kv, sent, { id, approvedAt }, keep);
  let reply;
  try {
    reply = await tools.ask({ method: 'POST', path: issue, body });
  } catch (error) {
    if (wantsAccess(error)) await release(true);
    throw error;
  }
  const refusal = refusedCreate[reply.status];
  if (refusal) {
    await release(true);
    throw new Plain(refusal);
  }
  if (reply.status !== 201) throw new Plain(uncertain);
  const { key } = JSON.parse(reply.body) as { key: string };
  if (typeof key !== 'string' || !issueKey.test(key)) throw new Plain(uncertain);
  const record: Saved = { key, owner: draft.owner, binding: item.binding, projectId: draft.input.projectId, approvedAt, proposalId: id };
  if (!await save(doneKey, record) || !await save('work:item:' + key, operation)) {
    return { key, say: 'Created ' + key + ', but we could not save our note of it. Keep this key.' };
  }
  const { say, inPlace } = await verify(tools, key, fields);
  // Write only after Jira confirms the item is in the approved space.
  if (!inPlace) return { key, say: say + (item.link ? ' The receipt link was not added.' : '') };
  const linkNote = item.link ? await addLink(key, item.link) : '';
  const propertyNote = await writeReceiptProperty(tools, key, item.summary);
  return { key, say: say + linkNote + propertyNote };
}

export async function approveWork(env: Delivery, raw: unknown) {
  try {
    const { draft, proposalId, salt } = await open(env, raw);
    const item = await prepare(env, salt, draft.input, proposalId);
    if (draft.seal !== seal(env, salt, proposalId, draft.until, draft.input, item)) throw invalid();
    return await send(env, proposalId, draft, item);
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return { refused: error instanceof Plain ? error.message : uncertain };
  }
}
