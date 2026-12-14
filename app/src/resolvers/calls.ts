import type { PageCalls, RepairOutcome, ScanSource, SourceFile } from '@bib/contracts';
import { loadFolder, loadRepo, requireJiraCalls, type LoadedFiles } from '../input/index.ts';
import { bestInput } from '../jira/boards.ts';
import { Plain } from '../plain.ts';
import { oneCallOf } from '../proof/call-only.ts';
import { finishProof, openScan, ownerOf, runStep, startProof, walkStep, type Person, type Tools } from '../proof/check.ts';
import { appIn, argsIn, asInput, atTheEdge, callIdIn, levelIn, play410In, proofIdIn, scanIdIn, scopeIn, sourceIn, whichIn } from './edge.ts';

// The page calls that find, repair and check. Each one checks its input, opens only what belongs to this person, and
// answers with a result or with one plain sentence.

type Mine = 'startScan' | 'getRepair' | 'bestInput' | 'startProof' | 'runStep' | 'walkStep' | 'finishProof';
export type Calls = { [Name in Mine]: (person: () => Person, input: unknown) => ReturnType<PageCalls[Name]> };

export interface CallTools {
  /** Made for each call, so nothing of one person can stay for the next one. */
  tools: () => Tools;
  sample: () => SourceFile[];
  /** Reads a public repository. A test puts its own in here. */
  repo?: typeof loadRepo;
}

export function makeCalls({ tools: make, sample, repo = loadRepo }: CallTools): Calls {
  const answer = <Name extends Mine>(run: (tools: Tools, person: Person, input: Record<string, unknown>) => ReturnType<PageCalls[Name]>) =>
    (person: () => Person, input: unknown): ReturnType<PageCalls[Name]> => {
      const tools = make();
      return atTheEdge(async () => run(tools, person(), asInput(input)), tools.log) as ReturnType<PageCalls[Name]>;
    };

  const open = async (tools: Tools, person: Person, input: Record<string, unknown>) => {
    const [scanId, callId] = [scanIdIn(input), callIdIn(input)];
    const scan = await openScan(tools, await tools.store.salt(), person, scanId);
    const facts = scan.report.calls.find((call) => call.id === callId);
    const entry = scan.report.entries[callId];
    const known = tools.catalogue.entries.find(({ id }) => id === facts?.call.entryId);
    if (!facts) throw new Plain('We do not know this call. Scan the app again.');
    return { scan, callId, facts, entry, known };
  };

  const load = async (source: ScanSource): Promise<LoadedFiles> => {
    if (source.kind === 'repo') return repo(source.url, source.ref || undefined);
    if (source.kind === 'files') return loadFolder(source.files);
    const files = sample();
    return { files, found: files.length, skipped: [] };
  };

  return {
    startScan: answer<'startScan'>(async (tools, person, input) => {
      const source = sourceIn(input);
      const started = tools.clock();
      const { files, found, skipped } = await load(source);
      const read = tools.engine.scan(files);
      requireJiraCalls(read);
      // The files that the engine never got to see count too, so that nothing is left out without a word.
      const report = { ...read, filesFound: found, skipped: [...skipped, ...read.skipped] };
      const scanId = await tools.store.saveScan({ owner: ownerOf(await tools.store.salt(), person), files, report }, 'page');
      tools.log({ step: 'scan', from: source.kind, files: files.length, skipped: report.skipped.length, calls: report.calls.length, unreadable: report.unreadable.length, ms: Math.round(tools.clock() - started) });
      return { scanId, report };
    }),

    getRepair: answer<'getRepair'>(async (tools, person, input): Promise<RepairOutcome> => {
      const level = levelIn(input);
      const { scan, callId } = await open(tools, person, input);
      return tools.engine.repair(scan.files, callId, level);
    }),

    bestInput: answer<'bestInput'>(async (tools, person, input) => {
      const scope = scopeIn(input);
      const { scan, callId, facts, entry, known } = await open(tools, person, input);
      if (scope === 'call') {
        if (!known) throw new Plain('We do not know this call. Scan the app again.');
        const one = oneCallOf(facts, known);
        const found = await bestInput(tools, known, one.facts, one.entry, { usesApproximate: known.countCall !== undefined, holdsTotal: true });
        tools.log({ step: 'pick', scope, passedOver: found.passedOver, notAsked: found.notAsked, items: 'items' in found ? found.items : 0 });
        return found;
      }
      // The quick repair costs the least, so it is the one to size the list for. `startProof` checks the chosen one again.
      const repair = (['cheap', 'fallback'] as const).map((level) => tools.engine.repair(scan.files, callId, level)).find((one) => one.kind === 'patched');
      if (!entry || !known || repair?.kind !== 'patched') throw new Plain('We have no repair for this call, so there is nothing to check.');
      const found = await bestInput(tools, known, facts, entry, repair);
      tools.log({ step: 'pick', passedOver: found.passedOver, notAsked: found.notAsked, items: 'items' in found ? found.items : 0 });
      return found;
    }),

    startProof: answer<'startProof'>((tools, person, input) =>
      startProof(tools, person, { scanId: scanIdIn(input), callId: callIdIn(input), args: argsIn(input), level: levelIn(input), app: appIn(input), scope: scopeIn(input), play410: play410In(input) })),
    runStep: answer<'runStep'>((tools, person, input) => runStep(tools, person, { proofId: proofIdIn(input), which: whichIn(input) })),
    walkStep: answer<'walkStep'>((tools, person, input) => walkStep(tools, person, { proofId: proofIdIn(input) })),
    finishProof: answer<'finishProof'>((tools, person, input) => finishProof(tools, person, { proofId: proofIdIn(input) })),
  };
}
