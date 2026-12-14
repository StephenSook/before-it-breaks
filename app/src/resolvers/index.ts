import type { PageCalls } from '@bib/contracts';
import { makeResolver, type Request } from '@forge/resolver';
import { COMMIT, engine } from '../engine.ts';
import { notBuilt } from '../not-built.ts';

/** One backend answer for each call in `PageCalls`. TypeScript stops the build when one is missing or has another form. */
type Answers = {
  [Name in keyof PageCalls]: (request: Request<Parameters<PageCalls[Name]>[0]>) => ReturnType<PageCalls[Name]>;
};

/** A call that is not ready fails with that sentence. It never gives back an empty result that looks real. */
const unfinished = (name: keyof PageCalls) => (): never => {
  throw new Error(notBuilt(name).say);
};

const answers: Answers = {
  startScan: unfinished('startScan'),
  getRepair: unfinished('getRepair'),
  bestInput: unfinished('bestInput'),
  startProof: unfinished('startProof'),
  runStep: unfinished('runStep'),
  walkStep: unfinished('walkStep'),
  finishProof: unfinished('finishProof'),
  makePractice: unfinished('makePractice'),
  removePractice: unfinished('removePractice'),
  proposeWork: unfinished('proposeWork'),
  approveWork: unfinished('approveWork'),
  rejectWork: unfinished('rejectWork'),
};

/** Everything our pages can ask for. */
export const page = makeResolver({
  engineVersion: () => ({ engine: engine().version(), commit: COMMIT }),
  ...answers,
});
