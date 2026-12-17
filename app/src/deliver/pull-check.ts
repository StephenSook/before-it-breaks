import { CHECKER_URL } from '@bib/contracts';
import { repository } from '../input/refs.ts';
import { validPath } from '../input/paths.ts';
import { Plain } from '../plain.ts';
import { judge, openScan, outOfDate, pinsAfter, sealed } from '../proof/check.ts';
import { filesSha256, hashParts } from '../proof/hash.ts';
import { noPatch } from '../proof/pull-request.ts';
import { runsOf } from '../store/index.ts';
import { changed, historyOf, who } from './history.ts';
import { read } from './jira.ts';
import { patchFile } from './patch.ts';
import type { Selection } from './pull-calls.ts';
import { revisionOf, type Delivery } from './work-item.ts';

export const sampleRepo = 'StephenSook/backlog-brief';
export const moved = () => new Plain('The code moved. Scan the branch again.');
const needBranch = () => new Plain('Scan a GitHub branch or open the sample first.');

export async function checkedPatch(env: Delivery, salt: string, input: Selection) {
  const { tools, person } = env;
  const { engine, store } = tools;
  const { scanId, callId, proofId } = input;
  const history = await historyOf(env, proofId);
  if (!history || history.running || history.summary.result !== 'SAME' || history.proof.origin !== 'live' ||
      history.proof.planted !== undefined || history.summary.scope !== 'code' || !history.target) {
    throw new Plain('Run the whole repair on live Jira first. It must give SAME ANSWER.');
  }
  const { proof, summary, target, forAll } = history;
  if (proof.pullRequest) throw noPatch();
  const { pins, level } = proof;
  if (pins.scope !== 'code' || proof.scanId !== scanId || proof.callId !== callId ||
      (input.level && input.level !== level) || !person.site) throw changed();
  const { files, report } = await openScan(tools, salt, person, scanId);
  const facts = report.calls.find(call => call.id === callId);
  if (!facts || facts.id !== proof.facts.id || facts.call.entryId !== proof.facts.call.entryId) throw changed();
  const repair = engine.repair(files, callId, level);
  if (repair.kind !== 'patched') throw changed();
  for (const { path } of [...files, ...repair.files]) {
    if (!validPath(path) || path.includes('..') || /(^|\/)\.git(\/|$)|\p{Cf}/iu.test(path)) {
      throw new Plain('Check each file path and scan again.');
    }
  }
  const revision = await revisionOf(env, scanId, pins.sourceSha256);
  let patch;
  try { patch = patchFile(files, repair, revision); }
  catch { throw new Plain('The patch no longer fits. Scan the branch again.'); }
  if (!patch.changed.length || outOfDate(proof, { files, patchSha256: patch.patchSha256, args: proof.args, who: who(salt, person) }) ||
      filesSha256(engine.toJs(files)) !== pins.oldExecutedSha256 ||
      filesSha256(engine.toJs(repair.files)) !== pins.newExecutedSha256) throw changed();

  const [kept, walk] = await Promise.all([store.openReads(proofId), store.openWalk(proofId)]);
  const reads = runsOf(kept);
  const { verdict } = judge(engine, { ...proof, pins: pinsAfter(proof, kept) }, target, reads, (kept.new?.controls ?? []).map(c => c.run), walk);
  if (verdict.result !== 'SAME' || verdict.control !== 'caught' || verdict.scope !== 'code') throw changed();
  // The original receipt encodes a free-text label. Sign the same facts without that label for the public link.
  // It is sealed like the first one. A pull request is public, so only numbers that a stranger may see go in.
  const receipt = summary.receipt && await tools.receipt?.({
    ...sealed(salt, { ...pins, targetSha256: target }, reads), verdict, app: '', madeAt: summary.at,
    shown: forAll.shown,
    callEnds: tools.catalogue.entries.find(e => e.id === facts.call.entryId)?.planFor ?? null,
    siteHash: hashParts(['site', salt, person.site]), accountHash: hashParts(['account', salt, person.site, person.account]),
  });
  if (!receipt || !/^[\w-]{390,540}$/.test(receipt)) throw new Plain('Run a new check with a signed receipt first.');
  // A pull request is public. It names a number only when our own count was held against it.
  const items = forAll.shown.counted;
  const on = items === null ? '' : ' on ' + count(items) + ' items';
  const title = 'Jira repair checked' + on + ': SAME ANSWER';
  // This number lets the App find its own open patch even after local records expire.
  const marker = '<!-- ' + BigInt('0x' + hashParts(['pull', salt, patch.patchSha256])).toString() + ' -->';
  const body = [
    'The original and repaired code gave the same answer' + on + ' on live Jira at ' + when(summary.at) + '.',
    readable(forAll.notes), 'Receipt: ' + CHECKER_URL + receipt, 'A person must review the change before merging.',
    marker,
  ].filter(Boolean).join('\n\n');
  return { revision, files, patch, title, body, marker };
}

export type Checked = Awaited<ReturnType<typeof checkedPatch>>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A count the way a person reads it: `4,641`. */
export const count = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
/** The notes of a check with each count written that way. Only the two lines that hold counts are touched. */
export const readable = (notes: string) =>
  notes.split('\n').map(line => /^(Before|Counted one by one): /.test(line) ? line.replace(/\d+/g, digits => count(Number(digits))) : line).join('\n');
/** A time the way a person reads it, always in UTC: `14 Dec 2026, 18:43 UTC`. */
export function when(ms: number) {
  const at = new Date(ms);
  const clock = at.toISOString().slice(11, 16);
  return at.getUTCDate() + ' ' + MONTHS[at.getUTCMonth()] + ' ' + at.getUTCFullYear() + ', ' + clock + ' UTC';
}

export async function destination(env: Delivery, { files, revision }: Checked) {
  if (revision.sample) {
    if (!env.tools.sample || filesSha256(files) !== filesSha256(env.tools.sample())) throw changed();
    return { project: sampleRepo, ref: 'HEAD', sample: true, commit: undefined, site: undefined };
  }
  const { url, ref, commit } = revision;
  if (revision.kind !== 'commit' || !url || !ref || !commit || !/^[0-9a-f]{40}$/.test(commit) ||
      /^refs\/tags\/|^[a-f0-9]{40}$/i.test(ref)) throw needBranch();
  const { host, project } = repository(url, ref);
  if (host !== 'github.com') throw needBranch();
  const sample = project.toLowerCase() === sampleRepo.toLowerCase();
  const branch = ref.replace(/^refs\/heads\//, '');
  if (sample) {
    // A repository scan also includes package.json. inspect checks it against our Git blob.
    const code = files.filter(file => file.path !== 'package.json');
    if (!env.tools.sample || filesSha256(code) !== filesSha256(env.tools.sample())) throw changed();
    return { project: sampleRepo, ref: branch, commit, sample, site: undefined };
  }
  // installContext is an opaque site id, not the site address. Never take the address from a page field.
  const { baseUrl } = await read<{ baseUrl: string }>(env.tools, '/rest/api/3/serverInfo');
  if (typeof baseUrl !== 'string' || !/^https:\/\/[\w.-]+\/?$/.test(baseUrl)) throw new Plain('Could not read this Jira site address.');
  return { project, ref: branch, commit, sample, site: baseUrl.replace(/\/$/, '') };
}
