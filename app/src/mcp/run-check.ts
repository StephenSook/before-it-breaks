import { historyOf } from '../deliver/history.ts';
import { startScan } from '../deliver/page.ts';
import type { Delivery } from '../deliver/work-item.ts';
import { wantsAccess } from '../jira/ask.ts';
import { bestInput } from '../jira/boards.ts';
import { Plain } from '../plain.ts';
import { finishProof, forSearch, openScan, runStep, startProof, walkStep, type Tools } from '../proof/check.ts';
import { nextStep } from '../proof/choose.ts';
import { knownEntry } from '../proof/moved.ts';
import type { Reads } from '../store/index.ts';
import { rememberCheck } from './last.ts';

const ALLOW = 'Open Before It Breaks in Jira once and allow it, then ask again.';
const NO_INPUT = {
  'empty-site': 'This Jira has no backlog with work in it.',
  'one-page': "Every backlog here fits on one page. That can't test the repair.",
  'too-big': 'Every backlog here would use too many Jira points.',
  'too-slow': 'This list is too long to read in time. Try a smaller list.',
};

const stopped = (reason: string, say: string) => ({
  known: false, complete: false, result: 'NOT PROVEN', word: 'NOT PROVEN', reason, say,
});

/** Use the same scan, point bookings and saved steps as the page. Only the sample can run here. */
async function check(env: Delivery, boardId: string | undefined, withinTime: () => void) {
  const { person, tools } = env;
  const { scanId, report } = await startScan(env, { source: { kind: 'sample' } });
  withinTime();
  const facts = report.calls[0];
  const entry = facts && report.entries[facts.id];
  const known = facts && knownEntry(tools.catalogue, facts);
  if (!facts || !known || !entry || facts.alreadyMoved) throw new Plain('We could not find the sample call.');
  const scan = await openScan(tools, await tools.store.salt(), person, scanId);
  const callId = facts.id;
  const cheap = tools.engine.repair(scan.files, callId, 'cheap');
  const repair = cheap.kind === 'patched' ? cheap : tools.engine.repair(scan.files, callId, 'fallback');
  if (repair.kind !== 'patched') throw new Plain(repair.message);
  const picked = await bestInput(forSearch(tools, scan.owner), known, facts, entry, repair, boardId);
  tools.log({ step: 'pick', passedOver: picked.passedOver, notAsked: picked.notAsked, items: 'items' in picked ? picked.items : 0 });
  withinTime();
  if ('none' in picked) return stopped(picked.none, NO_INPUT[picked.none]);

  const started = await startProof(tools, person, { scanId, callId, args: picked.args, level: repair.level, app: 'sample app' });
  if ('refused' in started) return stopped(started.refused, started.refused === 'too-slow' ? NO_INPUT['too-slow'] : 'This check would use too many Jira points.');
  const { proofId } = started;
  const reads: Reads = {};
  let counted = false;
  for (;;) {
    withinTime();
    const which = nextStep(reads, counted, repair);
    if (which === 'finish') break;
    if (which === 'walk') counted = (await walkStep(tools, person, { proofId })).done;
    else reads[which] = (await runStep(tools, person, { proofId, which })).run;
  }
  const { verdict } = await finishProof(tools, person, { proofId });
  withinTime();
  await rememberCheck(env, proofId);
  withinTime();
  const saved = await historyOf(env, proofId);
  withinTime();
  if (!saved || saved.running || !saved.summary.receipt) return stopped('receipt', 'We could not save a signed receipt.');
  const { result, word, reason, receipt, at } = saved.summary;
  const counts = Object.fromEntries(Object.entries(saved.totals).map(([name, value]) => [name, typeof value === 'number' ? value : 'no total']));
  const say = result === 'SAME' && saved.approximate
    ? 'The repaired code used an approximate count that matched our count.'
    : verdict.say.replace(/\. .+$/, '.');
  return { known: true, complete: true, result, word, reason, counts, board: picked.label, proofId, receipt, checkedAt: new Date(at).toISOString(), say };
}

/** All reads and waits share one clock. Leave time for the reply even if Jira stops answering. */
export async function runSample(env: Delivery, boardId: unknown) {
  const live = env.tools;
  const started = live.clock();
  const endsAt = started + 45_000;
  const timeout = new Plain('The sample check ran out of time.');
  const consent = new Plain(ALLOW);
  // A sample read can turn an exception into a failed read. Keep the reason for stopping.
  let stop: Plain | undefined;
  const withinTime = (wait = 0) => {
    if (live.clock() + wait >= endsAt) stop ??= timeout;
    if (stop) throw stop;
  };
  const tools: Tools = {
    ...live,
    log(line) {
      // A size error can include text from Jira.
      live.log(line.step === 'pick-sizes' ? { step: 'pick-sizes', lists: Number(line.lists) } : line);
    },
    async ask(request) {
      withinTime();
      try {
        const answer = await live.ask(request);
        if (answer.status === 401) stop = consent;
        withinTime();
        return answer;
      } catch (error) {
        if (wantsAccess(error)) stop = consent;
        throw error;
      }
    },
    async wait(ms) {
      withinTime(ms);
      await live.wait(ms);
    },
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (boardId !== undefined && (typeof boardId !== 'string' || !/^\d{1,19}$/.test(boardId))) {
      return stopped('boardId', 'Use only digits for boardId.');
    }
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        stop = timeout;
        reject(timeout);
      }, endsAt - live.clock());
    });
    return await Promise.race([check({ ...env, tools }, boardId, withinTime), deadline]);
  } catch (error) {
    if (stop === consent || wantsAccess(error)) return { known: false, complete: false, say: ALLOW };
    if (stop === timeout || live.clock() >= endsAt) return stopped('deadline', timeout.message);
    return stopped('failed', error instanceof Plain ? error.message : 'We could not finish the sample check.');
  } finally {
    clearTimeout(timer);
    live.log({ step: 'run-check', ms: live.clock() - started });
  }
}
