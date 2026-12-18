import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openEngine } from '@bib/engine';
import type { CallFacts, EntryPoint, Level, RepairOutcome, SourceFile, Verdict, Which } from '@bib/contracts';
import { catalogue } from '../../../packages/catalogue/src/index.ts';
import { withoutTypes } from '../../../packages/sandbox/test/jira.ts';
import { shapes, type GoldenShape } from '../../../tests/reference/golden-files.ts';
import { finishProof, runStep, startProof, walkStep, type Finished, type Person, type Stepped, type Tools } from '../../src/proof/check.ts';
import { nextStep, type Step } from '../../src/proof/choose.ts';
import { Plain } from '../../src/plain.ts';
import type { ProofEngine } from '../../src/proof/engine.ts';
import { filesSha256, sha256 } from '../../src/proof/hash.ts';
import type { PlantId } from '../../src/proof/planted.ts';
import { ownerOf } from '../../src/proof/check.ts';
import { makeStore, runsOf } from '../../src/store/index.ts';
import { memoryKv, type AfterEnd } from '../../src/store/kv.ts';
import { pretendJira, type Pretend } from './jira.ts';

export const shape = (id: string): GoldenShape => {
  const found = shapes.find((one) => one.id === id);
  if (!found) throw new Error(`There is no shape ${id}.`);
  return found;
};

const SAMPLE = new URL('../../../sample/', import.meta.url);
const text = (path: string): string => readFileSync(fileURLToPath(new URL(path, SAMPLE)), 'utf8');
/** Our sample app: its manifest and its code. */
export const sample: SourceFile[] = ['manifest.yml', ...readdirSync(new URL('src/', SAMPLE)).sort().map((name) => `src/${name}`)].map((path) => ({ path, text: text(path) }));

/** A patch that takes out every old line and puts in every new one. */
export function diffOf(before: SourceFile[], after: SourceFile[]): string {
  const lines = (from: string): string[] => from.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const write = (sign: string, all: string[]): string => all.map((line) => (line.endsWith('\n') ? sign + line : `${sign}${line}\n\\ No newline at end of file\n`)).join('');
  return before
    .flatMap(({ path, text }) => {
      const next = after.find((file) => file.path === path)?.text ?? text;
      if (next === text) return [];
      const [old, fresh] = [lines(text), lines(next)];
      return [`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${old.length} +1,${fresh.length} @@\n${write('-', old)}${write('+', fresh)}`];
    })
    .join('');
}

const NO_FACTS: CallFacts = {
  id: '',
  file: '',
  line: 1,
  call: { method: 'GET', family: 'board-issues', path: '', entryId: '', which: '2' },
  caller: 'requestJira',
  as: 'user',
  route: 'route-tag',
  params: { startAt: { kind: 'none' }, maxResults: { kind: 'none' }, jql: { kind: 'none', bounded: 'unknown' }, fields: { kind: 'none' }, expand: [] },
  reads: { total: 'no', startAt: false, maxResults: false, isLast: false, issues: 'no', fieldPaths: [], bodyEscapes: 'no' },
  loop: { kind: 'none', stops: [] },
  scopes: [],
  refusalFacts: { writesThenSearches: false, alsoDataCenter: false, connectSignIn: false },
  unread: [],
};

/** The engine that goes along with the app. `node scripts/build-app.mjs` makes it. */
export const rust = openEngine(new Uint8Array(readFileSync(new URL('../../assets/bib.wasm', import.meta.url))));

export interface Made {
  files: SourceFile[];
  swap: SourceFile[];
  repairs: Partial<Record<Level, SourceFile[]>>;
  facts: CallFacts;
  entry: EntryPoint;
  needs: GoldenShape['needs'];
  mustCatch: Partial<Record<Level, GoldenShape['mustCatch']['cheap']>>;
  holdsTotal: boolean;
  unreadable?: { file: string; line: number; why: string }[];
  skipped?: { path: string; why: string }[];
}

const partFacts = (part: GoldenShape['facts']): CallFacts => {
  const out = structuredClone(NO_FACTS) as unknown as Record<string, unknown>;
  for (const [name, value] of Object.entries(part)) out[name] = typeof value === 'object' && !Array.isArray(value) ? { ...(out[name] as object), ...value } : value;
  return { ...(out as unknown as CallFacts), id: 'call-1' };
};

export const madeFrom = ({ files, swap, cheap, fallback, facts, entry, needs, mustCatch, holdsTotal }: GoldenShape): Made => ({
  files,
  swap,
  repairs: { cheap, ...(fallback ? { fallback } : {}) },
  facts: partFacts(facts),
  entry,
  needs,
  mustCatch: { cheap: mustCatch.cheap, ...(mustCatch.fallback ? { fallback: mustCatch.fallback } : {}) },
  holdsTotal,
});

/** An engine that knows one app and gives the golden answers for it. */
export function engineFor(made: Made, more: Partial<ProofEngine> = {}): ProofEngine {
  const known = filesSha256(made.files);
  const check = (files: SourceFile[]): void => {
    if (filesSha256(files) !== known) throw new Error('This engine knows another app.');
  };
  return {
    functionNames: rust.functionNames,
    scan(files) {
      check(files);
      return {
        filesFound: files.length + (made.skipped?.length ?? 0),
        filesRead: files.length,
        skipped: made.skipped ?? [],
        calls: [made.facts],
        reportOnly: [],
        unreadable: made.unreadable ?? [],
        entries: { [made.facts.id]: made.entry },
        otherAtlassianCalls: 0,
        otherUses: [],
      };
    },
    repair(files, _callId, level): RepairOutcome {
      check(files);
      const after = made.repairs[level];
      const mustCatch = made.mustCatch[level];
      if (!after || !mustCatch) return { kind: 'refused', code: 'X5', message: 'We have no repair of this kind.' };
      const diff = diffOf(files, after);
      const usesApproximate = after.some(({ path, text }) => text.includes('/approximate-count`') && !files.find((file) => file.path === path)?.text.includes('/approximate-count`'));
      return { kind: 'patched', recipe: 'A2', level, files: after, diff, patchSha256: sha256(diff), needs: made.needs, usesApproximate, mustCatch, holdsTotal: made.holdsTotal };
    },
    swapOnly(files) {
      check(files);
      return made.swap;
    },
    toJs: (files) => withoutTypes(files),
    verdict: rust.verdict,
    canonical: rust.canonical,
    ...more,
  };
}

export const ANNA: Person = { account: 'anna', site: 'site-1', scopes: ['read:jira-work'] };
export const BEN: Person = { account: 'ben', site: 'site-1', scopes: ['read:jira-work'] };

export interface Bench extends Tools {
  jira: ReturnType<typeof pretendJira>;
  kv: ReturnType<typeof memoryKv>;
  lines: Record<string, unknown>[];
  /** Moves the clock forward. */
  later(ms: number): void;
}

/** Everything a check needs, with a pretend Jira, storage in memory and a clock that a test can move. */
export function bench(engine: ProofEngine, jira: Pretend = {}, after?: AfterEnd): Bench {
  let ahead = 0;
  const clock = () => Date.now() + ahead;
  const kv = memoryKv(clock, after);
  const lines: Record<string, unknown>[] = [];
  const pretend = pretendJira(jira);
  return {
    jira: pretend,
    kv,
    lines,
    later: (ms) => {
      ahead += ms;
    },
    store: makeStore(kv, clock),
    engine,
    sample: () => sample,
    catalogue,
    ask: (request) => pretend.ask(request),
    clock,
    // Short, but a real pause, so that a window that waits lets the other one work.
    wait: () => new Promise((done) => setTimeout(done, 5)),
    log: (line) => lines.push(line),
  };
}

export async function saveApp(tools: Tools, person: Person, files: SourceFile[]): Promise<{ scanId: string; callId: string }> {
  const owner = ownerOf(await tools.store.salt(), person);
  const report = tools.engine.scan(files);
  const scanId = await tools.store.saveScan({ owner, files, report }, 'page');
  return { scanId, callId: report.calls[0]?.id ?? '' };
}

export interface Walked {
  proofId: string;
  /** The steps in the order in which they ran. */
  order: Step[];
  steps: Partial<Record<Which, Stepped>>;
  counted: number | null;
  verdict: Verdict;
  swap: Verdict;
  ended: Finished;
}

export interface Options {
  files: SourceFile[];
  args: unknown[];
  level?: Level;
  person?: Person;
  play410?: boolean;
  planted?: PlantId;
  /** Runs before each step, so a test can change the world in the middle of a check. */
  before?: (step: Step, proofId: string) => void | Promise<void>;
}

export async function start(tools: Tools, { files, args, level = 'cheap', person = ANNA, play410 = false, planted }: Options): Promise<string> {
  const { scanId, callId } = await saveApp(tools, person, files);
  const started = await startProof(tools, person, { scanId, callId, args, level, app: 'a test', play410, ...(planted === undefined ? {} : { planted }) });
  if ('refused' in started) throw new Error(`refused: ${started.pointsEstimate} points`);
  return started.proofId;
}

/** The steps that are left, in the order that the page takes them. */
export async function carryOn(tools: Tools, proofId: string, { person = ANNA, before }: Pick<Options, 'person' | 'before'> = {}): Promise<Walked> {
  const order: Step[] = [];
  const steps: Walked['steps'] = {};
  let counted: number | null = null;
  // The page leaves a count that breaks out and goes on, so that the verdict can say what was missing.
  let noCount = false;
  const proof = await tools.store.openProof(ownerOf(await tools.store.salt(), person), proofId);
  for (;;) {
    const reads = runsOf(await tools.store.openReads(proofId));
    const step = nextStep(reads, noCount || (await tools.store.openWalk(proofId)) !== undefined, proof!.pins);
    order.push(step);
    await before?.(step, proofId);
    if (step === 'finish') {
      const ended = await finishProof(tools, person, { proofId });
      return { proofId, order, steps, counted, ...ended, ended };
    }
    if (step === 'walk') {
      try {
        counted = (await walkStep(tools, person, { proofId })).items;
      } catch (error) {
        if (!(error instanceof Plain)) throw error;
        noCount = true;
      }
    } else steps[step] = await runStep(tools, person, { proofId, which: step });
  }
}

export async function prove(tools: Tools, options: Options): Promise<Walked> {
  return carryOn(tools, await start(tools, options), options);
}
