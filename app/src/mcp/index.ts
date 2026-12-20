import { getAppContext } from '@forge/api';
import { countsLine, historyOf } from '../deliver/history.ts';
import { COMMIT } from '../engine.ts';
import { PLANTED } from '../proof/planted.ts';
import { SIMULATED } from '../proof/retired.ts';
import { liveTools, personOf } from '../resolvers/live.ts';
import { forgeKv } from '../store/forge.ts';
import { advice, fieldText, inspect, many, one, pullId, Refusal, uuid } from './facts.ts';
import { nextAnswer } from './next.ts';
import { itemReceipt } from './receipt.ts';
import { runSample } from './run-check.ts';
import { requestPull, requestReview } from './pending.ts';

interface Context {
  accountId?: unknown;
  principal?: { accountId?: unknown };
  installContext?: unknown;
  cloudId?: unknown;
}
interface Answer {
  known: boolean;
  complete: boolean;
  say: string;
  [field: string]: unknown;
}
const fields = {
  'check-calls': 'calls_json', 'get-repair': 'facts_json', 'check-repair': 'facts_json',
  'get-proof': 'proof_id', 'propose-work': 'items_json', 'next-breaks': null, 'run-check': 'boardId',
  'check-receipt': 'issue_key',
} as const;

function deployment() {
  try {
    const { appVersion, environmentType } = getAppContext();
    if (appVersion && environmentType) return { version: appVersion, environment: environmentType };
  } catch {
    // Outside Forge there is no deployment context.
  }
  return { version: 'unknown', environment: 'unknown' };
}

// Forge passes the fields and the trusted context separately. Never unwrap a page payload here.
function handler(tool: keyof typeof fields) {
  return async (raw?: unknown, context?: Context): Promise<Answer> => {
    const field = fields[tool];
    const meta = {
      tool, app: 'Before It Breaks', ...deployment(), commit: COMMIT, site: '',
      assumed: tool === 'run-check' ? 'Only the sample app on your Jira, as you.' :
        tool === 'next-breaks' ? 'Only your latest scan and saved check on this site. No new check.' :
        tool === 'get-proof' ? 'Only your saved run in this install. No new check.' :
        tool === 'check-receipt' ? 'Only this work item and its receipt link, read as you. No new check.' :
        'Only the reported calls and the catalogue. No source or Jira data was read.',
    };
    const answer = (data: Answer) => ({ ...meta, ...data });
    try {
      // Rovo sends two fields of its own, seen live on 14 December 2026. Neither ever names the person or the site here.
      const sent = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      const own = ['context', 'orgId'];
      const extra = Object.keys(sent).filter(key => key !== field && !own.includes(key));
      if (tool === 'run-check' && (extra.length || (raw !== undefined && sent !== raw))) {
        throw new Refusal('Send only an optional boardId in digits.');
      }
      if (extra.length) liveTools().log({ step: 'extra-fields', tool, names: extra.slice(0, 10).map(key => /^[\w.-]{1,40}$/.test(key) ? key : '?').join(' ') });
      if (own.some(key => key in sent)) raw = Object.fromEntries(Object.entries(sent).filter(([key]) => !own.includes(key)));
      const text = field && field !== 'boardId' ? fieldText(raw, field) : '';
      const fromCloud = typeof context?.cloudId === 'string' && context.cloudId ? 'ari:cloud:jira::site/' + context.cloudId : undefined;
      const installContext = context?.installContext ?? fromCloud;
      const accountId = context?.accountId ?? context?.principal?.accountId;
      if (typeof installContext === 'string') meta.site = installContext;
      if (!meta.site || typeof accountId !== 'string' || !accountId ||
          (context?.principal?.accountId && context.principal.accountId !== accountId) ||
          (fromCloud && fromCloud !== installContext)) throw new Refusal('Sign in to the same Jira site and try again.');
      const person = personOf({ accountId, installContext });
      if (tool === 'run-check') return answer(await runSample({ kv: forgeKv, person, tools: liveTools(), version: COMMIT }, sent.boardId));
      if (tool === 'next-breaks') return answer(await nextAnswer({ kv: forgeKv, person, tools: liveTools() }));
      if (tool === 'check-receipt') return answer(await itemReceipt(liveTools().ask, text));
      if (field === 'calls_json') return answer(inspect(many(text, field)));
      if (field === 'facts_json') return answer(advice(one(text), tool === 'check-repair'));
      if (field === 'items_json') {
        if (text.trimStart().startsWith('{')) {
          meta.assumed = 'Only your saved proof. The page checks the branch before approval.';
          const proofId = pullId(text);
          return answer(await requestPull({ kv: forgeKv, person, tools: liveTools(), version: COMMIT }, proofId));
        }
        const calls = many(text, field);
        return answer(await requestReview({ kv: forgeKv, person, tools: liveTools(), version: COMMIT }, calls));
      }
      const id = uuid(text);
      const history = await historyOf({ kv: forgeKv, person, tools: liveTools() }, id);
      if (!history) return answer({ known: false, complete: false, say: 'No proof saved in this install. Check the site, app and proof_id.' });
      const { origin, planted } = history.proof;
      const told = (say: string) => [origin !== 'live' && SIMULATED, planted && PLANTED, say].filter(Boolean).join(' ');
      if (history.running) return answer({ known: true, complete: false, step: history.step, proofId: id, origin, ...(planted ? { planted } : {}),
        say: told(history.expired ? 'The check expired. Start again on the page.' : 'The check is still running. Keep the page open.') });
      const canAsk = origin === 'live' && planted === undefined && history.summary.receipt &&
        history.summary.scope === 'code' && history.summary.result === 'SAME';
      return answer({ known: true, complete: true, ...history.summary, origin, ...(planted ? { planted } : {}),
        ...(canAsk ? { proposePull: { tool: 'propose-work', items_json: JSON.stringify({ pull: id }) } } : {}),
        // A live check also says its four counts in the page's words. A simulated one keeps only its word: its first
        // read is the switched-off call, which the page shows as OFF, not as a count.
        say: told(origin === 'live' ? `${history.summary.word}. ${countsLine(history)}` : history.summary.word) });
    } catch (error) {
      return answer({ known: false, complete: false, say: error instanceof Refusal ? error.message :
        (field ?? tool) + '. Could not check this request. Use the app page to check it before trying again.' });
    }
  };
}

export const checkCalls = handler('check-calls');
export const getRepair = handler('get-repair');
export const checkRepair = handler('check-repair');
export const getProof = handler('get-proof');
export const proposeWork = handler('propose-work');
export const nextBreaks = handler('next-breaks');
export const runCheck = handler('run-check');
export const checkReceipt = handler('check-receipt');
