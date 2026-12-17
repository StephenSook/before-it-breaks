import type { PageCalls } from '@bib/contracts';
import { makeResolver, type Request } from '@forge/resolver';
import { COMMIT, engine } from '../engine.ts';
import { makeCalls, type Calls } from './calls.ts';
import { forgeKv } from '../store/forge.ts';
import { makeFilterCalls } from './filters.ts';
import { liveTools, personOf, sample } from './live.ts';
import { makeSpaceCalls } from './spaces.ts';
import { makeWatchCalls } from './watch.ts';

/** One backend answer for each call that finds, repairs or proves. The calls that write are in `../deliver/page.ts`. */
type Answers = {
  [Name in keyof Calls & keyof PageCalls]: (request: Request<Parameters<PageCalls[Name]>[0]>) => ReturnType<PageCalls[Name]>;
};

const calls = makeCalls({ tools: liveTools, sample });
const built = <Name extends keyof Calls & keyof PageCalls>(name: Name) =>
  ((request: Request<unknown>) => calls[name](() => personOf(request.context), request.payload)) as unknown as Answers[Name];

const answers: Answers = {
  listRepositories: built('listRepositories'),
  scanRepository: built('scanRepository'),
  startScan: built('startScan'),
  getRepair: built('getRepair'),
  bestInput: built('bestInput'),
  startProof: built('startProof'),
  runStep: built('runStep'),
  walkStep: built('walkStep'),
  finishProof: built('finishProof'),
  makePractice: built('makePractice'),
  removePractice: built('removePractice'),
};

const spaces = makeSpaceCalls({ tools: liveTools });
const saved = makeFilterCalls({ tools: liveTools, kv: forgeKv });
const daily = makeWatchCalls({ log: (line) => console.log(JSON.stringify(line)) });

/** Everything that only reads. `../deliver/page.ts` adds the rest and is what Forge starts. */
export const page = makeResolver({
  engineVersion: () => ({ engine: engine().version(), commit: COMMIT }),
  workSpaces: (request: Request<unknown>) => spaces.workSpaces(() => personOf(request.context), request.payload),
  getWatch: (request: Request<unknown>) => daily.getWatch(() => personOf(request.context), request.payload),
  markWatchSeen: (request: Request<unknown>) => daily.markWatchSeen(() => personOf(request.context), request.payload),
  quietFilters: (request: Request<unknown>) => saved.quietFilters(() => personOf(request.context), request.payload),
  countFilter: (request: Request<unknown>) => saved.countFilter(() => personOf(request.context), request.payload),
  practiceSpaces: (request: Request<unknown>) => calls.practiceSpaces(() => personOf(request.context), request.payload),
  ...answers,
});
