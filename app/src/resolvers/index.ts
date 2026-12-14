import type { PageCalls } from '@bib/contracts';
import { makeResolver, type Request } from '@forge/resolver';
import { COMMIT, engine } from '../engine.ts';
import { notBuilt } from '../not-built.ts';
import { makeCalls, type Calls } from './calls.ts';
import { liveTools, personOf, sample } from './live.ts';

/** One backend answer for each call in `PageCalls`. TypeScript stops the build when one is missing or has another form. */
type Answers = {
  [Name in keyof PageCalls]: (request: Request<Parameters<PageCalls[Name]>[0]>) => ReturnType<PageCalls[Name]>;
};

/** A call that is not ready fails with that sentence. It never gives back an empty result that looks real. */
const unfinished = (name: keyof PageCalls) => (): never => {
  throw new Error(notBuilt(name).say);
};

/** The page shows these words where the preview goes, and again after a press. No work item is made. */
const NO_WORK = 'Work items are not built yet. Nothing was made.';

const calls = makeCalls({ tools: liveTools, sample });
const built = <Name extends keyof Calls>(name: Name) =>
  ((request: Request<unknown>) => calls[name](() => personOf(request.context), request.payload)) as unknown as Answers[Name];

const answers: Answers = {
  startScan: built('startScan'),
  getRepair: built('getRepair'),
  bestInput: built('bestInput'),
  startProof: built('startProof'),
  runStep: built('runStep'),
  walkStep: built('walkStep'),
  finishProof: built('finishProof'),
  makePractice: unfinished('makePractice'),
  removePractice: unfinished('removePractice'),
  proposeWork: async () => ({ proposalId: 'not-built', preview: NO_WORK }),
  approveWork: async () => ({ refused: NO_WORK }),
  rejectWork: async () => ({ rejected: true }),
};

/** Everything our pages can ask for. */
export const page = makeResolver({
  engineVersion: () => ({ engine: engine().version(), commit: COMMIT }),
  ...answers,
});
