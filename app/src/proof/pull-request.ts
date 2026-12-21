import type { CallFacts, Need, PageCalls, Pins, PullRequest, RunRecord, ScanReport, SourceFile, Verdict } from '@bib/contracts';
import type { loadPullRequest } from '../input/index.ts';
import { Plain } from '../plain.ts';
import { pageOf } from './budget.ts';
import { JIRA_ONLY, type ProofEngine } from './engine.ts';
import { filesSha256, hashParts } from './hash.ts';

type Versions = NonNullable<Awaited<ReturnType<PageCalls['startScan']>>['pullRequest']>['versions'];

/** The two trees live only as long as the scan. Only the public reference travels with the proof. */
export interface PullScan {
  source: PullRequest;
  baseSha: string;
  files: SourceFile[];
  versions: Versions;
  skipped: ScanReport['skipped'];
  unreadable: ScanReport['unreadable'];
}

export const noPatch = () => new Plain("Use the pull request's version for this check.");

const factoryRefusal = 'Check a fix cannot compare a factory that returns a function. Scan the app directly to check this call.';

export function matchPull(engine: ProofEngine, report: ScanReport, { url, base, head }: Awaited<ReturnType<typeof loadPullRequest>>): PullScan {
  report.calls = report.calls.filter(call => !call.alreadyMoved);
  if (!report.calls.length && !report.reportOnly.length && !report.untraced?.length) throw new Plain('We found no retiring Jira call in the base of this pull request.');
  const read = engine.scan(head.files);
  const skipped = [...head.skipped, ...read.skipped];
  const names = new Map<SourceFile, ReturnType<ProofEngine['functionNames']>>();
  const bindings = (file: SourceFile) => {
    if (!names.has(file)) names.set(file, engine.functionNames(file));
    return names.get(file);
  };
  const paths = new Map(head.files.map(file => [file.path, file]));
  const versions: Versions = {};
  const runnable = engine.toJs(head.files).length > 0;
  for (const { id, call } of report.calls) {
    if (call.family === 'confluence') {
      versions[id] = { refused: JIRA_ONLY };
      continue;
    }
    const entry = report.entries[id];
    const file = entry && paths.get(entry.file);
    if (!file || !entry) {
      versions[id] = { refused: 'We could not find the original file in the pull request.' };
      continue;
    }
    // The box calls a top-level binding by name, so a call in a method would run a same-name function instead.
    if (entry.nonModule) {
      versions[id] = { refused: 'This call sits in a method or a nested function. We can only check a top-level function.' };
      continue;
    }
    // The head can add a parameter or a branch the base never needed.
    if (entry.factory) {
      versions[id] = { refused: factoryRefusal };
      continue;
    }
    // Only a named declaration has a local binding. Expressions must stay the default.
    const original = entry.fn === 'default' && base.files.find(source => source.path === entry.file);
    const fn = original ? bindings(original)?.find(binding => binding.default)?.name : entry.fn;
    const functions = bindings(file);
    if (!functions || !runnable) {
      versions[id] = { refused: 'We could not read the function or a helper in the pull request.' };
    } else if (!fn || functions.filter(binding => binding.name === fn).length !== 1) {
      versions[id] = { refused: 'We could not find the same function in the original file. Check for a rename or deletion.' };
    } else if (functions.some(binding => binding.name === fn && binding.factory)) {
      versions[id] = { refused: factoryRefusal };
    } else if (read.calls.some(other => {
      if (other.alreadyMoved || other.call.entryId !== call.entryId || other.file !== entry.file) return false;
      const target = read.entries[other.id];
      if (!target) return true;
      // A nested helper can still take the old path for a different caller.
      // Match its enclosing function, never an unrelated method of the same name.
      const name = target.nonModule ? target.enclosingFn : target.fn;
      return name === fn || (name === 'default' && functions.some(binding => binding.default && binding.name === fn));
    })) {
      versions[id] = { refused: 'The pull request still uses the retiring call in this function.' };
    } else {
      if (original && fn !== 'default') report.entries[id] = { ...entry, fn, exported: false };
      // No recipe, so no exemption for unread code. Budget for reading every page and counting independently.
      // A cheaper approximate count is identified from the actual Jira calls before the hidden tests.
      versions[id] = { holdsTotal: true, usesApproximate: false };
    }
  }
  return { source: { url, headSha: head.commit }, baseSha: base.commit, files: head.files, versions, skipped, unreadable: read.unreadable };
}

export function versionFor(pull: PullScan, facts: CallFacts) {
  const version = pull.versions[facts.id];
  if (!version) throw new Plain('Scan the pull request again.');
  if ('refused' in version) throw new Plain('NOT PROVEN. ' + version.refused);
  // A count-only base has no page size to use for the head's time estimate.
  return facts.params.maxResults.value === 0 ? version : { ...version, countPage: pageOf(facts) };
}

export const pullHash = (pull: PullScan) =>
  hashParts(['pull request', pull.source.url, pull.baseSha, pull.source.headSha, filesSha256(pull.files)]);

/** Keep the evidence requirements of the old call even when no automatic recipe fits. */
export function pullRepair(pull: PullScan, facts: CallFacts) {
  const needs: Need[] = ['not-empty'];
  if (facts.params.maxResults.value !== 0) needs.push('total-over-one-page');
  if (facts.loop.kind !== 'none') needs.push('two-pages');
  if (facts.reads.total === 'zero-check-only') needs.push('zero-and-some');
  if (facts.reads.fieldPaths.length) needs.push('fields-present');
  if (facts.call.family === 'workflow-search') needs.push('scope-seen');
  // A return type can omit issues even when the whole page reaches the answer.
  const countOnly = facts.reads.issues === 'no' && (facts.reads.bodyEscapes === 'no' || facts.params.maxResults.value === 0);
  const mustCatch: Pins['mustCatch'] = countOnly ? ['count'] : ['item'];
  return { ...versionFor(pull, facts), needs, mustCatch, patchSha256: pullHash(pull) };
}

export function pullControls(read: RunRecord, required: Pins['mustCatch'], second?: RunRecord): Pins['mustCatch'] {
  // An exact total comes from items. A count call must also react to a lower count.
  if (!read.usedCount && !second?.usedCount) return ['item'];
  return required.includes('item') ? ['item', 'count'] : ['count'];
}

export function pullVerdict(verdict: Verdict, read?: RunRecord): Verdict {
  if (verdict.reason !== 'read-failed' || !read) return verdict;
  if (read.refusals.some(part => part.reason === 'missing-part')) {
    return { ...verdict, say: 'The pull request uses a helper we cannot run.' };
  }
  if (read.state === 'error' && !read.failures.length) {
    return { ...verdict, say: "We could not run the pull request's function or one of its helpers." };
  }
  return verdict;
}
