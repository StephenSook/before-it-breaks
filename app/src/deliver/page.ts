import { makeResolver, type Request } from '@forge/resolver';
import { COMMIT } from '../engine.ts';
import { loadRepo } from '../input/index.ts';
import { repository } from '../input/refs.ts';
import { wantsAccess } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import { openScan } from '../proof/check.ts';
import { filesSha256 } from '../proof/hash.ts';
import { makeCalls } from '../resolvers/calls.ts';
import { asInput, callIdIn, levelIn, scanIdIn } from '../resolvers/edge.ts';
import { page as other } from '../resolvers/index.ts';
import { liveTools, personOf, sample } from '../resolvers/live.ts';
import { forgeKv } from '../store/forge.ts';
import { checkShipped, closeWork, openWork } from './close.ts';
import { uncertain } from './jira.ts';
import { patchFile } from './patch.ts';
import { approveWork, proposeWork, rejectWork, reviewWork, revisionOf, saveRevision, type Delivery, type Source } from './work-item.ts';

/** Keep the resolved commit alongside the scan. Never resolve a moving branch twice. */
export async function startScan(env: Delivery, input: unknown) {
  let revision: Source | undefined;
  const calls = makeCalls({
    tools: () => env.tools, sample,
    async repo(url, ref) {
      const { host, project } = repository(url, ref);
      const loaded = await (env.repo ?? loadRepo)(url, ref);
      const label = ref && ref !== loaded.commit ? ' (' + ref + ')' : '';
      revision = { kind: 'commit', name: loaded.commit + label, url: 'https://' + host + '/' + project };
      return loaded;
    },
  });
  const found = await calls.startScan(() => env.person, input);
  if (revision) await saveRevision(env, found.scanId, revision);
  return found;
}

export async function getPatch(env: Delivery, raw: unknown) {
  const input = asInput(raw);
  const scanId = scanIdIn(input);
  const { files } = await openScan(env.tools, await env.tools.store.salt(), env.person, scanId);
  const repair = env.tools.engine.repair(files, callIdIn(input), levelIn(input));
  if (repair.kind === 'refused') throw new Plain(repair.message);
  return patchFile(files, repair, await revisionOf(env, scanId, filesSha256(files)));
}

function pageCall<T>(run: (env: Delivery, input: unknown) => Promise<T>) {
  return async ({ context, payload }: Request<unknown>) => {
    try {
      const person = personOf(context);
      if (!person.site) throw new Plain('Open the page on your Jira site.');
      return await run({ person, tools: liveTools(), kv: forgeKv, version: COMMIT }, payload);
    } catch (error) {
      if (wantsAccess(error)) throw error;
      // A resolver's general failure text assumes a read. A write can lose its reply after Jira saved it.
      const message = error instanceof Plain || (run === startScan && error instanceof Error && error.stack === error.message)
        ? error.message : uncertain;
      throw Object.assign(new Error(message), { stack: message });
    }
  };
}

const calls = {
  startScan: pageCall(startScan), getPatch: pageCall(getPatch),
  reviewWork: pageCall(reviewWork),
  proposeWork: pageCall(proposeWork), approveWork: pageCall(approveWork), rejectWork: pageCall(rejectWork),
  openWork: pageCall(openWork), checkShipped: pageCall(checkShipped), closeWork: pageCall(closeWork),
};
const deliver = makeResolver(calls);

export const page: typeof other = (...args) =>
  Object.hasOwn(calls, args[0].call.functionKey) ? deliver(...args) : other(...args);
