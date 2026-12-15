import { randomUUID } from 'node:crypto';
import { getAppContext } from '@forge/api';
import type { PageCalls, Receipt, Result } from '@bib/contracts';
import { wantsAccess } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import { ownerOf } from '../proof/check.ts';
import { ANSWER_MS } from '../store/index.ts';
import { put, take } from '../store/pack.ts';
import { closeGuidance, sourceOf } from './close.ts';
import { graphCopy, graphSay, type GraphState, type LinkNote } from './graph.ts';
import { mergeCommitOf } from './pull-record.ts';
import { historyOf, who } from './history.ts';
import { issue, issueKey, oneLine } from './jira.ts';
import { just, type Delivery, type Saved } from './work-item.ts';

// What the panel on a work item shows. One read: our own note of the item, then one question to Jira as the person
// who looks. When we added the receipt to the item as a link and the check still opens with a result, it also asks
// Teamwork Graph as that person: at most four pages, and it waits at most four seconds for all of them.
// It never repeats text from the work item, and it changes nothing in Jira.

/** The saved result that a work item was made with. It says what held on that day, so it is never shown without `at`. */
export interface PanelResult {
  result: Result;
  /** When the check ended, in milliseconds since 1970. */
  at: number;
  /** The numbers on screen: before the repair, after it, and our own count. */
  shown: Receipt['shown'];
  /** The public address that checks the receipt. Null when the check has none. */
  receipt: string | null;
}

/** The one next step on a work item. `say` is the same sentence that `openWork` gives for this item. */
export type PanelNext =
  /** Closed after a new check of the shipped commit. */
  | { step: 'checked'; say: string; commit: string }
  /** A new check can close it. `openId` goes to `checkShipped` with the shipped commit. */
  | { step: 'check'; say: string; openId: string; mergeCommit?: string }
  /** Nothing can be done from the panel. */
  | { step: 'none'; say: string };

/** What the panel on a Jira work item shows. Always one of these: never an error and never nothing. */
export type PanelView =
  /** We did not make this item, or this person can't open it. Both read the same. `page` is the path of our page. */
  | { is: 'not-ours'; say: string; page: string | null }
  /** Jira gave no answer, so nothing is known. */
  | { is: 'no-answer'; say: string }
  /** Ours, but this person may not see the proof, or the item moved. One sentence, no number and no name. */
  | { is: 'line'; say: string }
  | {
      is: 'ours';
      key: string;
      /** Null when the item was made without a finished check, and when we can no longer open that check. */
      result: PanelResult | null;
      /** True when the item names a check that we can no longer open: its time is up, or it no longer fits the item. */
      gone: boolean;
      file: string;
      /** Null when we keep no check that knows the line. */
      line: number | null;
      /** The day to plan for, as Atlassian gives it. Null when it has given none. */
      ends: string | null;
      /** In milliseconds since 1970. */
      approvedAt: number;
      /** Jira's account id of the person who approved the item. It is always the person who looks. */
      approvedBy: string;
      /** Only on an item that an agent proposed: which agent, and what it said it read. */
      agent?: { proposedBy: string; read: string };
      /** Only on an item that got the receipt as a link: what Teamwork Graph holds for it, read as the person. */
      graph?: { state: GraphState; say: string };
      next: PanelNext;
      page: string | null;
    };

/** What the panel can ask the backend. The page never asks `panel`, so it is not one of the page's calls. */
export interface PanelCalls extends Pick<PageCalls, 'checkShipped' | 'closeWork'> {
  /**
   * What the panel shows me. Forge names the work item that the panel stands on, so nobody can ask about another one.
   * It asks Jira one question as me, and none for an item that we did not make. It changes nothing in Jira.
   */
  panel(input: Record<string, never>): Promise<PanelView>;
}

const NOT_OURS = 'Before It Breaks has not checked this item.';
const BUSY = 'Jira is busy. Try again in a minute.';
const MOVED = "This item moved to another space. We can't show its check here.";
const NOT_YOURS = 'Only the person who approved this item can see its check here. Ask them for the receipt.';

/** The longest that the panel waits for Teamwork Graph. The rest of the panel waits with it. */
export const GRAPH_MS = 4_000;

/** Gives what `work` gives, or `late` when that takes longer than `ms`. An answer that comes later is dropped. */
function inTime<T>(work: Promise<T>, ms: number, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clock = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(late), ms);
  });
  return Promise.race([work, clock]).finally(() => clearTimeout(timer));
}

/** Where the panel stands: the work item, and the path of our own page on this site. */
export interface Place {
  key: unknown;
  page: string | null;
}

type App = () => { appAri: { appId: string }; environmentAri: { environmentId: string } };
const part = /^[a-f0-9-]{36}$/;

/**
 * Forge says which item the panel stands on, so the person's browser can't name another one. The page is at
 * `/jira/apps/{appId}/{envId}`: https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/
 */
export function placeOf(context: { extension?: unknown }, app: App = getAppContext): Place {
  const extension = context.extension as { issue?: { key?: unknown } } | null | undefined;
  const key = typeof extension === 'object' ? extension?.issue?.key : undefined;
  try {
    const { appAri: { appId }, environmentAri: { environmentId } } = app();
    return { key, page: part.test(appId) && part.test(environmentId) ? '/jira/apps/' + appId + '/' + environmentId : null };
  } catch {
    return { key, page: null };
  }
}

type Ticket = { id?: unknown; key?: unknown; fields?: { project?: { id?: unknown }; status?: { statusCategory?: { key?: unknown } }; updated?: unknown } };

/** The item as the person may see it now. `closed` is every answer that means "not for you", and it tells no more. */
async function live({ tools }: Delivery, key: string): Promise<Ticket | 'closed' | 'busy'> {
  let answer;
  try {
    answer = await tools.ask({ method: 'GET', path: issue + '/' + key + '?fields=project,status,updated' });
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return 'busy';
  }
  if (answer.status === 403 || answer.status === 404) return 'closed';
  if (answer.status !== 200) return 'busy';
  try {
    const ticket = JSON.parse(answer.body) as Ticket | null;
    return typeof ticket?.key === 'string' && typeof ticket.fields?.project?.id === 'string' ? ticket : 'busy';
  } catch {
    return 'busy';
  }
}

type Bound = Exclude<Saved['binding'], { agent: unknown }>;

/**
 * The check that the item was made with, when it is still the one that the item names: live, finished, and pinned to
 * the same code, repair, call and input. A simulated check, a check of a repair that we broke on purpose and a check
 * of another repair give nothing here.
 */
async function checkOf(env: Delivery, binding: Bound): Promise<{ result: PanelResult; line: number | null } | undefined> {
  let history;
  try {
    history = await historyOf(env, binding.proofId!);
  } catch (error) {
    if (error instanceof Plain) return undefined;
    throw error;
  }
  if (!history || history.running) return undefined;
  const { proof, summary } = history;
  const { pins, facts } = proof;
  if (proof.origin !== 'live' || proof.planted || proof.callId !== binding.callId || pins.sourceSha256 !== binding.source ||
      pins.patchSha256 !== binding.patch || pins.argsSha256 !== binding.args) return undefined;
  const { old, new: after, counted } = summary.counts;
  return {
    result: { result: summary.result, at: summary.at, shown: { old, new: after, counted }, receipt: summary.receipt },
    line: Number.isSafeInteger(facts.line) && facts.line > 0 ? facts.line : null,
  };
}

/**
 * The start of a closing check. A check that closes the item must be newer than this, so a reload of the work item
 * gives the same one back for as long as it lasts.
 */
async function opening(env: Delivery, salt: string, key: string): Promise<string> {
  const { tools, kv, person, version } = env;
  const now = tools.clock();
  const owner = ownerOf(salt, person);
  const actor = who(salt, person);
  const name = 'panel-open-' + key;
  const last = (await tools.store.openOwn(owner, name)) as { openId?: unknown } | undefined;
  if (typeof last?.openId === 'string' && part.test(last.openId)) {
    const opened = (await take(kv, 'work:open:' + last.openId, now)) as { key?: unknown; actor?: unknown; version?: unknown } | undefined;
    if (opened?.key === key && opened.actor === actor && opened.version === version) return last.openId;
  }
  const openId = randomUUID();
  if (!await put(kv, 'work:open:' + openId, { key, actor, at: now, version }, { now, ttlMs: ANSWER_MS, once: true })) throw new Plain(BUSY);
  await tools.store.saveOwn(owner, name, { openId });
  return openId;
}

export async function panelOf(env: Delivery, raw: unknown, { key, page }: Place): Promise<PanelView> {
  just(raw, []);
  const { tools, kv, person } = env;
  const notOurs: PanelView = { is: 'not-ours', say: NOT_OURS, page };
  if (typeof key !== 'string' || !issueKey.test(key)) return notOurs;
  const now = tools.clock();
  // An install that never made anything has no salt, and a read must not make one.
  const salt = await kv.get('salt');
  if (typeof salt !== 'string') return notOurs;
  const operation = await take(kv, 'work:item:' + key, now);
  const saved = typeof operation === 'string' ? (await take(kv, 'work:done:' + operation, now)) as Saved | undefined : undefined;
  if (!saved || saved.key !== key) return notOurs;

  // Jira decides who may open the item. Before it has said yes, we do not even say that the item is ours.
  const current = await live(env, key);
  if (current === 'closed') return notOurs;
  if (current === 'busy') return { is: 'no-answer', say: BUSY };
  if (current.key !== key || current.fields!.project!.id !== saved.projectId) return { is: 'line', say: MOVED };
  if (saved.owner !== ownerOf(salt, person)) return { is: 'line', say: NOT_YOURS };

  const { binding, approvedAt } = saved;
  const done = current.fields!.status?.statusCategory?.key === 'done';
  const agent = 'agent' in binding ? binding.agent : undefined;
  const bound = 'agent' in binding ? undefined : binding;
  const guidance = closeGuidance(binding);
  const url = sourceOf(binding);
  // Our own note of the link we added. Without it there is nothing to compare, so the graph is not asked.
  const link = env.graph ? (await take(kv, 'work:link:' + key, now)) as Partial<LinkNote> | undefined : undefined;
  const checking = bound?.proofId ? checkOf(env, bound) : Promise.resolve(undefined);
  // The panel shows what the graph holds under the result of the check. Without that result the graph is not asked.
  const reading = checking.then(check => check && env.graph && typeof link?.url === 'string' && typeof link.title === 'string'
    ? inTime(graphCopy(env.graph, typeof current.id === 'string' ? current.id : '', { title: link.title, url: link.url }, tools.log), GRAPH_MS,
      'no-answer' as const)
    : undefined);
  const [closed, check, openId, mergeCommit, graph] = await Promise.all([
    take(kv, 'work:closed:' + key, now) as Promise<{ commit?: unknown; updated?: unknown } | undefined>,
    checking,
    !done && !guidance ? opening(env, salt, key) : undefined,
    !done && !guidance && bound?.proofId && bound.patch && url
      ? mergeCommitOf(env, saved.owner, bound.proofId, bound.patch, url) : undefined,
    reading,
  ]);
  const checked = done && typeof closed?.updated === 'string' && closed.updated === current.fields!.updated &&
    typeof closed.commit === 'string' && /^[a-f0-9]{40}$/.test(closed.commit);
  const next: PanelNext = checked ? { step: 'checked', say: 'Checked before closing.', commit: closed.commit as string }
    : done ? { step: 'none', say: 'Not checked since it was closed.' }
      : openId ? { step: 'check', say: 'Run a new check. Enter the commit you shipped.', openId, ...(mergeCommit ? { mergeCommit } : {}) }
        : { step: 'none', say: guidance! };
  return {
    is: 'ours', key,
    result: check?.result ?? null,
    gone: !!bound?.proofId && !check,
    file: oneLine(binding.file).slice(0, 300),
    line: check?.line ?? null,
    ends: tools.catalogue.entries.find(entry => entry.id === binding.entryId)?.planFor ?? null,
    approvedAt,
    approvedBy: person.account,
    ...(agent ? { agent: { proposedBy: oneLine(agent.proposedBy).slice(0, 200), read: oneLine(agent.read).slice(0, 200) } } : {}),
    ...(graph ? { graph: { state: graph, say: graphSay(graph, link?.at, now) } } : {}),
    next, page,
  };
}
