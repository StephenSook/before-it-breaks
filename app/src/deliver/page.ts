import type { PageCalls } from '@bib/contracts';
import { makeResolver, type Request } from '@forge/resolver';
import { COMMIT } from '../engine.ts';
import { loadPullRequest, loadRepo } from '../input/index.ts';
import { repository } from '../input/refs.ts';
import { wantsAccess } from '../jira/ask.ts';
import { rememberCheck, rememberScan } from '../mcp/last.ts';
import { waiting } from '../mcp/pending.ts';
import { Plain } from '../plain.ts';
import { openScan } from '../proof/check.ts';
import { filesSha256 } from '../proof/hash.ts';
import { noPatch } from '../proof/pull-request.ts';
import { makeCalls, type Calls } from '../resolvers/calls.ts';
import { asInput, callIdIn, levelIn, proofIdIn, scanIdIn, sourceIn } from '../resolvers/edge.ts';
import { page as other } from '../resolvers/index.ts';
import { liveTools, personOf, sample } from '../resolvers/live.ts';
import { forgeKv } from '../store/forge.ts';
import { checkShipped, closeWork, openWork } from './close.ts';
import { liveGraph } from './graph.ts';
import { read, spaceDetails, uncertain } from './jira.ts';
import { panelOf, placeOf, type PanelCalls } from './panel.ts';
import { patchFile } from './patch.ts';
import { openPull, previewPull, pullState } from './pull.ts';
import type { PullCalls } from './pull-calls.ts';
import { receiptItems } from './receipt-items.ts';
import type { WorkCalls } from './work-calls.ts';
import { approveWork, just, proposeWork, rejectWork, reviewWork, revisionOf, saveRevision, type Delivery, type Source } from './work-item.ts';

/** Keep the resolved commit alongside the scan. Never resolve a moving branch twice. */
export async function startScan(env: Delivery, input: unknown) {
  const { source: raw, skipped = 0 } = just(input, ['source', 'skipped']);
  const source = asInput(raw);
  if (typeof skipped !== 'number' || !Number.isSafeInteger(skipped) || skipped < 0 || (skipped && source.kind !== 'files')) {
    throw new Plain('Check the number of skipped files.');
  }
  just(source, source.kind === 'repo' ? ['kind', 'ref', 'url'] : source.kind === 'files' ? ['kind', 'files'] : source.kind === 'pull-request' ? ['kind', 'url'] : ['kind']);
  if (source.kind === 'files' && Array.isArray(source.files)) {
    for (const file of source.files) just(file, ['path', 'text']);
  }
  let revision: Source | undefined = source.kind === 'sample' ? { kind: 'snapshot', name: 'sample', sample: true } : undefined;
  const calls = makeCalls({
    tools: () => env.tools, sample: env.tools.sample ?? sample,
    pull: url => loadPullRequest(url, env.repo),
    async repo(url, ref) {
      const { host, project, ref: requested } = repository(url, ref);
      const loaded = await (env.repo ?? loadRepo)(url, ref);
      const label = ref && ref !== loaded.commit ? ' (' + ref + ')' : '';
      const resolved = loaded.ref ?? requested;
      revision = {
        kind: 'commit', name: loaded.commit + label, url: 'https://' + host + '/' + project,
        commit: loaded.commit, ref: resolved,
      };
      return loaded;
    },
  });
  const found = await calls.startScan(() => env.person, input);
  if (revision) await saveRevision(env, found.scanId, revision);
  await rememberScan(env, found, sourceIn(asInput(input)).kind, skipped);
  return found;
}

async function finishProof(env: Delivery, input: unknown) {
  const calls = makeCalls({ tools: () => env.tools, sample });
  const result = await calls.finishProof(() => env.person, input);
  await rememberCheck(env, proofIdIn(asInput(input)));
  return result;
}

export async function getPatch(env: Delivery, raw: unknown) {
  const input = just(raw, ['scanId', 'callId', 'level']);
  const scanId = scanIdIn(input);
  const { files, pull } = await openScan(env.tools, await env.tools.store.salt(), env.person, scanId);
  if (pull) throw noPatch();
  const repair = env.tools.engine.repair(files, callIdIn(input), levelIn(input));
  if (repair.kind === 'refused') throw new Plain(repair.message);
  return patchFile(files, repair, await revisionOf(env, scanId, filesSha256(files)));
}

export async function pendingWork(env: Delivery, raw: unknown) {
  just(raw, []);
  return waiting(env);
}

export async function listSpaces(env: Delivery, raw: unknown) {
  const { search } = just(raw, ['search']);
  if (typeof search !== 'string' || !search.isWellFormed() || search.length > 200) {
    throw new Plain('Use up to 200 characters for the space search.');
  }
  const query = search.trim();
  const path = '/rest/api/3/project/search?maxResults=50&action=create' + (query ? '&query=' + encodeURIComponent(query) : '');
  const { values } = await read<{ values: ReturnType<typeof spaceDetails>[] }>(env.tools, path);
  if (!Array.isArray(values)) throw new Plain('Could not read the spaces. Try again.');
  return values.slice(0, 50).map(spaceDetails);
}

function pageCall<T>(run: (env: Delivery, input: unknown) => Promise<T>) {
  return async ({ context, payload }: Request<unknown>) => {
    try {
      const person = personOf(context);
      if (!person.site) throw new Plain('Open the page on your Jira site.');
      const graph = liveGraph(context as { cloudId?: unknown });
      return await run({ person, tools: liveTools(), kv: forgeKv, version: COMMIT, ...(graph ? { graph } : {}) }, payload);
    } catch (error) {
      if (wantsAccess(error)) throw error;
      // A resolver's general failure text assumes a read. A write can lose its reply after Jira saved it.
      const message = error instanceof Plain || ((run === startScan || run === finishProof) && error instanceof Error && error.stack === error.message)
        ? error.message : uncertain;
      throw Object.assign(new Error(message), { stack: message });
    }
  };
}

type Backend = Omit<PageCalls, keyof WorkCalls> & WorkCalls & PanelCalls & PullCalls;
const calls = {
  startScan: pageCall(startScan), finishProof: pageCall(finishProof), getPatch: pageCall(getPatch),
  previewPull: pageCall(previewPull), openPull: pageCall(openPull), pullState: pageCall(pullState),
  listSpaces: pageCall(listSpaces), pendingWork: pageCall(pendingWork), reviewWork: pageCall(reviewWork),
  proposeWork: pageCall(proposeWork), approveWork: pageCall(approveWork), rejectWork: pageCall(rejectWork),
  openWork: pageCall(openWork), checkShipped: pageCall(checkShipped), closeWork: pageCall(closeWork),
  receiptItems: pageCall(receiptItems),
  // The panel asks about the work item it stands on. Forge names that item in the context.
  panel: (request: Request<unknown>) => pageCall((env, input) => panelOf(env, input, placeOf(request.context)))(request),
} satisfies { [K in Exclude<keyof Backend, keyof Calls> | 'startScan' | 'finishProof']: (request: Request<Parameters<Backend[K]>[0]>) => ReturnType<Backend[K]> };
const deliver = makeResolver(calls);

// Check the remaining page calls before forwarding them to their own handlers.
const fields = {
  listRepositories: ['owner', 'page'], scanRepository: ['project'],
  getRepair: ['scanId', 'callId', 'level'], bestInput: ['scanId', 'callId', 'scope'],
  startProof: ['scanId', 'callId', 'args', 'level', 'app', 'scope', 'play410', 'planted'], runStep: ['proofId', 'which', 'position'],
  walkStep: ['proofId'], finishProof: ['proofId'], makePractice: ['projectId', 'batchId'], removePractice: ['batchId'],
  practiceSpaces: ['projectId', 'mineOnly'],
} satisfies Record<Exclude<keyof Calls, keyof typeof calls> | 'finishProof', string[]>;

export const page: typeof other = async (...args) => {
  const { functionKey, payload } = args[0].call;
  if (Object.hasOwn(fields, functionKey)) just(payload, fields[functionKey as keyof typeof fields]);
  if (Object.hasOwn(calls, functionKey)) return deliver(...args);
  return other(...args);
};
