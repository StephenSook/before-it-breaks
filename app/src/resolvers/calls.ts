import type { PageCalls, RepairOutcome, ScanSource, SourceFile } from '@bib/contracts';
import { loadFolder, loadPullRequest, loadRepo, requireJiraCalls, type LoadedFiles } from '../input/index.ts';
import { bestInput } from '../jira/boards.ts';
import { makePractice, practiceSpaces, removePractice } from '../jira/practice.ts';
import { Plain } from '../plain.ts';
import { costOf } from '../proof/budget.ts';
import { oneCallOf } from '../proof/call-only.ts';
import { finishProof, forSearch, openScan, ownerOf, runStep, startProof, walkStep, type Person, type Tools } from '../proof/check.ts';
import { knownEntry } from '../proof/moved.ts';
import { matchPull, noPatch, versionFor } from '../proof/pull-request.ts';
import { listRepositories, scanRepository } from './repositories.ts';
import { appIn, argsIn, asInput, atTheEdge, batchIdIn, callIdIn, levelIn, mineOnlyIn, plantedIn, play410In, positionIn, projectIdIn, proofIdIn, scanIdIn, scopeIn, sourceIn, whichIn } from './edge.ts';

// The page calls that find, repair and check. Each one checks its input, opens only what belongs to this person, and
// answers with a result or with one plain sentence.

type Mine = 'listRepositories' | 'scanRepository' | 'startScan' | 'getRepair' | 'bestInput' | 'startProof' | 'runStep' | 'walkStep' | 'finishProof' | 'makePractice' | 'removePractice';
export type Calls = { [Name in Mine]: (person: () => Person, input: unknown) => ReturnType<PageCalls[Name]> } & {
  /** The spaces that can take practice items. It only reads, so it can be asked before the press. */
  practiceSpaces: (person: () => Person, input: unknown) => ReturnType<typeof practiceSpaces>;
};

/** These two change Jira, so an error in the middle of them must not say that nothing happened. */
const MAYBE_MADE = 'Something went wrong on our side. Some practice items may be there already. Press again to go on, or remove them.';
const MAYBE_LEFT = 'Something went wrong on our side. Some practice items may still be there. Press remove again.';

export interface CallTools {
  /** Made for each call, so nothing of one person can stay for the next one. */
  tools: () => Tools;
  sample: () => SourceFile[];
  /** Reads a public repository. A test puts its own in here. */
  repo?: typeof loadRepo;
  pull?: typeof loadPullRequest;
}

export function makeCalls({ tools: make, sample, repo = loadRepo, pull = loadPullRequest }: CallTools): Calls {
  const answer = <Name extends Mine>(run: (tools: Tools, person: Person, input: Record<string, unknown>) => ReturnType<PageCalls[Name]>, ours?: string) =>
    (person: () => Person, input: unknown): ReturnType<PageCalls[Name]> => {
      const tools = make();
      return atTheEdge(async () => run(tools, person(), asInput(input)), tools.log, ours) as ReturnType<PageCalls[Name]>;
    };

  const open = async (tools: Tools, person: Person, input: Record<string, unknown>) => {
    const [scanId, callId] = [scanIdIn(input), callIdIn(input)];
    const scan = await openScan(tools, await tools.store.salt(), person, scanId);
    const facts = scan.report.calls.find((call) => call.id === callId);
    const entry = scan.report.entries[callId];
    const known = knownEntry(tools.catalogue, facts);
    if (!facts) throw new Plain('We do not know this call. Scan the app again.');
    return { scan, callId, facts, entry, known };
  };

  const load = async (source: Exclude<ScanSource, { kind: 'pull-request' }>): Promise<LoadedFiles> => {
    if (source.kind === 'repo') return repo(source.url, source.ref || undefined);
    if (source.kind === 'files') return loadFolder(source.files);
    const files = sample();
    return { files, found: files.length, skipped: [] };
  };

  return {
    listRepositories: answer<'listRepositories'>(listRepositories),
    scanRepository: answer<'scanRepository'>((tools, person, input) => scanRepository(tools, person, input, repo)),

    startScan: answer<'startScan'>(async (tools, person, input) => {
      const source = sourceIn(input);
      const started = tools.clock();
      const owner = ownerOf(await tools.store.salt(), person);
      const place = await tools.store.start(owner, 'scans');
      try {
        const loaded = source.kind === 'pull-request' ? await pull(source.url) : { base: await load(source) };
        const { files, found, skipped } = loaded.base;
        const read = tools.engine.scan(files);
        requireJiraCalls(read);
        // The files that the engine never got to see count too, so that nothing is left out without a word.
        const report = { ...read, filesFound: found, skipped: [...skipped, ...read.skipped] };
        const compared = 'head' in loaded ? matchPull(tools.engine, report, loaded) : undefined;
        const scan = { owner, files, report, sourceKind: source.kind, ...(compared && { pull: compared }) };
        const scanId = await tools.store.saveScan(scan, source.kind === 'repo' ? 'repo' : 'page');
        await place.keep();
        tools.log({ step: 'scan', from: source.kind, files: files.length, skipped: report.skipped.length, calls: report.calls.length, unreadable: report.unreadable.length, ms: Math.round(tools.clock() - started) });
        return { scanId, report, ...(compared && { pullRequest: { ...compared.source, versions: compared.versions } }) };
      } catch (error) {
        await place.release();
        throw error;
      }
    }),

    getRepair: answer<'getRepair'>(async (tools, person, input): Promise<RepairOutcome> => {
      const level = levelIn(input);
      const { scan, callId } = await open(tools, person, input);
      if (scan.pull) throw noPatch();
      return tools.engine.repair(scan.files, callId, level);
    }),

    bestInput: answer<'bestInput'>(async (tools, person, input) => {
      const scope = scopeIn(input);
      const { scan, callId, facts, entry, known } = await open(tools, person, input);
      if (scan.pull) {
        if (scope === 'call' || !entry || !known) throw noPatch();
        return bestInput(forSearch(tools, scan.owner), known, facts, entry, versionFor(scan.pull, facts));
      }
      if (scope === 'call') {
        if (facts.alreadyMoved) throw new Plain('Run the app code for this check.');
        if (!known) throw new Plain('We do not know this call. Scan the app again.');
        const one = oneCallOf(facts, known);
        const found = await bestInput(forSearch(tools, scan.owner), known, one.facts, one.entry, { usesApproximate: known.countCall !== undefined, holdsTotal: true });
        tools.log({ step: 'pick', scope, passedOver: found.passedOver, notAsked: found.notAsked, items: 'items' in found ? found.items : 0 });
        return found;
      }
      // The quick repair costs the least, so it is the one to size the list for. `startProof` checks the chosen one again.
      const repairs = (['cheap', 'fallback'] as const).map((level) => tools.engine.repair(scan.files, callId, level)).filter((one) => one.kind === 'patched');
      const repair = repairs[0];
      if (!entry || !known || repair?.kind !== 'patched') throw new Plain('We have no repair for this call, so there is nothing to check.');
      const found = await bestInput(forSearch(tools, scan.owner), known, facts, entry, repair);
      tools.log({ step: 'pick', passedOver: found.passedOver, notAsked: found.notAsked, items: 'items' in found ? found.items : 0 });
      if ('none' in found || repairs.length < 2) return found;
      const estimates = Object.fromEntries(repairs.map(one => [one.level, costOf(facts, one, found.items).points]));
      return { ...found, estimates };
    }),

    startProof: answer<'startProof'>((tools, person, input) =>
      startProof(tools, person, { scanId: scanIdIn(input), callId: callIdIn(input), args: argsIn(input), level: levelIn(input), app: appIn(input), scope: scopeIn(input), play410: play410In(input), ...(input.planted === undefined ? {} : { planted: plantedIn(input)! }) })),
    runStep: answer<'runStep'>((tools, person, input) => {
      const position = positionIn(input);
      return runStep(tools, person, { proofId: proofIdIn(input), which: whichIn(input), ...(position === undefined ? {} : { position }) });
    }),
    walkStep: answer<'walkStep'>((tools, person, input) => walkStep(tools, person, { proofId: proofIdIn(input) })),
    finishProof: answer<'finishProof'>((tools, person, input) => finishProof(tools, person, { proofId: proofIdIn(input) })),

    practiceSpaces: (person, input) => {
      const tools = make();
      return atTheEdge(async () => {
        const given = asInput(input);
        return practiceSpaces(tools, person(), { mineOnly: mineOnlyIn(given), ...(given.projectId === undefined ? {} : { projectId: projectIdIn(given) }) });
      }, tools.log);
    },
    makePractice: answer<'makePractice'>((tools, person, input) => makePractice(tools, person, { projectId: projectIdIn(input), ...(input.batchId === undefined ? {} : { batchId: batchIdIn(input) }) }), MAYBE_MADE),
    removePractice: answer<'removePractice'>((tools, person, input) => removePractice(tools, person, { batchId: batchIdIn(input) }), MAYBE_LEFT),
  };
}
