import type { CallFacts, Entry, EntryPoint, Level, Patched, SourceFile, Verdict } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { WALK_PAGE } from './describe.ts';
import { requireJiraProof } from './engine.ts';
import { filesSha256, hashParts } from './hash.ts';
import { countRequest } from './size.ts';

// Compares the calls and not the code, for code that we can't run. From the engine's facts about one call we write a
// small function that makes that call the old way, and one that makes it the new way. The box runs both like any other
// code, and the same verdict reads them. Nothing of the maker's code is in here, so every hash is of our own function.

/** The end of every sentence about such a check. */
export const NOT_RUN = 'Your code was not run.';

/** What a person has to give, and the facts that our own function goes by. */
export interface OneCall {
  entry: EntryPoint;
  facts: CallFacts;
}

const KIND: Record<string, EntryPoint['params'][number]['kind']> = { boardId: 'board', sprintId: 'sprint', epicId: 'epic', epicIdOrKey: 'epic' };
const FILE = 'before-it-breaks/one-call.js';
const FN = 'oneCall';
/** Jira's page when the code names no size. */
const PAGE = 50;

/** Whether we can make this call from the facts alone. If not, one sentence says why. Anything that we would have to guess is a no. */
export function oneCallOf(facts: CallFacts, known: Entry): OneCall {
  requireJiraProof(facts);
  const { params, call, refusalFacts } = facts;
  const no = (why: string): never => {
    throw new Plain(`${why} So we can not compare the calls.`);
  };
  // A maker has seen the new call answer 403 in such an app. We ask as another kind of app, so we would not see it.
  if (refusalFacts.connectSignIn) return no('This app signs in the Connect way, and the new call may refuse it there.');
  if ((known.family !== 'board-issues' && known.family !== 'search') || !known.replacement) return no('We do not know how to make this call by itself.');
  if (call.method !== 'GET' || known.method !== 'GET') return no('This call sends a POST, and our checker only lets reads out.');
  if (params.startAt.kind === 'fixed' || params.startAt.kind === 'from-caller') return no('This code starts in the middle of the list, and the new call can not jump there.');
  if (params.maxResults.kind === 'from-caller') return no('This code gets its page size while it runs.');
  if (params.fields.kind === 'built') return no('This code picks its fields while it runs.');
  if (known.family === 'search' && params.jql.kind === 'none') return no('This search has no filter, and the new call refuses that.');

  const ids = [...known.path.matchAll(/\{(\w+)\}/g)].map(([, name = '']) => ({ name, kind: KIND[name] ?? ('unknown' as const) }));
  const query = params.jql.kind === 'none' ? [] : [{ name: 'jql', kind: 'jql' as const }];
  return {
    entry: { file: FILE, fn: FN, exported: true, params: [...ids, ...query] },
    // Our function gives back whole items and the total. The query is what the person types.
    facts: { ...facts, params: { ...params, jql: { ...params.jql, kind: params.jql.kind === 'none' ? 'none' : 'from-caller' } }, reads: { ...facts.reads, total: 'number', fieldPaths: [] } },
  };
}

interface Request {
  method: string;
  path: string;
  body?: string;
}

/** Everything that changes from one call to the next, as plain data. The code around it is always the same. */
interface Plan {
  as: 'asUser' | 'asApp';
  path: string;
  params: Record<string, string>;
  /** The page size that the code names, or none. */
  size: number | null;
  /** How many items the code wants: one page, all of them, or a number where its loop stops. */
  most: number;
  loop: boolean;
}

const ASK = `const ask = async (path, params) => {
  const query = new URLSearchParams(params).toString();
  const answer = await api[CALL.as]().requestJira(assumeTrustedRoute(query === '' ? path : path + '?' + query));
  return answer.json();
};
const sized = (size) => (size === null ? {} : { maxResults: size });
`;

const HEAD = (plan: object): string => `// Before It Breaks wrote this file. It makes one Jira call and gives back its items, its total and its end mark.
import api, { assumeTrustedRoute } from '@forge/api';

const CALL = ${JSON.stringify(plan, null, 2)};

${ASK}`;

const oldWay = (plan: Plan): string => `${HEAD(plan)}
export async function ${FN}() {
  const items = [];
  let total;
  for (;;) {
    const page = await ask(CALL.path, { ...CALL.params, ...sized(CALL.size), ...(CALL.loop ? { startAt: items.length } : {}) });
    items.push(...page.issues);
    total = page.total;
    if (!CALL.loop || page.issues.length === 0 || !(items.length < total) || items.length >= CALL.most) break;
  }
  return { items, total, ended: items.length >= total };
}
`;

/** `count` is Jira's count call. Without one, our function goes through every page and counts. */
const newWay = (plan: Plan, count: Request | null): string => `${HEAD({ ...plan, count })}
const next = (token) => (token ? { nextPageToken: token } : {});

async function countAll() {
  let total = 0;
  let token;
  for (;;) {
    const page = await ask(CALL.path, { ...CALL.params, fields: 'id', maxResults: ${WALK_PAGE}, ...next(token) });
    total += page.issues.length;
    token = page.nextPageToken;
    if (page.isLast === true || !token) return total;
  }
}

async function askCount() {
  const { method, path, body } = CALL.count;
  const options = body === undefined ? {} : { method, headers: { 'Content-Type': 'application/json' }, body };
  return (await (await api[CALL.as]().requestJira(assumeTrustedRoute(path), options)).json()).count;
}

export async function ${FN}() {
  const items = [];
  let token;
  let last;
  for (;;) {
    // A loop asks for whole pages. A single page that came back short is filled up to the size that the code wants.
    const size = CALL.loop || items.length === 0 ? CALL.size : CALL.most - items.length;
    const page = await ask(CALL.path, { ...CALL.params, ...sized(size), ...next(token) });
    items.push(...page.issues);
    last = page.isLast === true;
    token = page.nextPageToken;
    if (last || !token || items.length >= CALL.most) break;
  }
  const total = CALL.count ? await askCount() : await countAll();
  // A full last page still has a token, and the page behind it is empty.
  if (!last && token && items.length >= total) last = (await ask(CALL.path, { ...CALL.params, ...sized(CALL.size), ...next(token) })).issues.length === 0;
  return { items, total, ended: last };
}
`;

/** The three versions for the box, and what the verdict must be told about them. The same form as a repair of the maker's code. */
export interface CallVersions {
  old: SourceFile[];
  swap: SourceFile[];
  new: SourceFile[];
  repair: Pick<Patched, 'needs' | 'usesApproximate' | 'mustCatch' | 'holdsTotal' | 'patchSha256'>;
  swapPatchSha256: string;
  /** What `sourceSha256` is made of. Never the maker's files. */
  source: SourceFile[];
}

const file = (text: string): SourceFile[] => [{ path: FILE, text }];

export function callVersions({ entry, facts }: OneCall, known: Entry, args: readonly unknown[], level: Level): CallVersions {
  const { params, loop } = facts;
  const value = new Map(entry.params.map(({ name }, n) => [name, args[n]]));
  const place = (path: string): string =>
    path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const id = value.get(name);
      if ((typeof id !== 'string' && typeof id !== 'number') || !/^[\w-]{1,50}$/.test(String(id))) throw new Plain('Give us the number of the board, the sprint or the epic. We ask Jira about that one.');
      return String(id);
    });
  const jql = value.get('jql');
  if (value.has('jql') && (typeof jql !== 'string' || jql.trim() === '')) throw new Plain('Type the query that your code sends. We can not see it in your code.');

  const named = params.fields.names?.join(',') ?? '';
  const shared = { ...(typeof jql === 'string' ? { jql } : {}), ...(params.expand.length > 0 ? { expand: params.expand.join(',') } : {}), ...(params.properties?.length ? { properties: params.properties.join(',') } : {}) };
  const looped = loop.kind !== 'none';
  const size = params.maxResults.kind === 'fixed' ? (params.maxResults.value ?? null) : null;
  const all = loop.cap ?? Number.MAX_SAFE_INTEGER;
  const plan: Plan = {
    // Code that asks as the app, or where we can't tell, is written the same way. The result then says who was asked.
    as: facts.as === 'user' ? 'asUser' : 'asApp',
    path: place(known.path),
    params: { ...shared, ...(named === '' ? {} : { fields: named }), ...(params.validateQuery === undefined ? {} : { validateQuery: params.validateQuery }) },
    size,
    most: looped ? all : (size ?? PAGE),
    loop: looped,
  };
  const path = place((known.replacement as { path: string }).path);
  // The new search gives ids only, unless the fields are named. These are the ones that the old search gave by itself.
  const fields = named !== '' ? named : known.family === 'search' ? '*navigable' : '';
  const count = level === 'cheap' ? countRequest(known, facts, entry, args) : null;
  // The quick way asks for one page and takes it as it comes. The exact way fills a page that came back short.
  const fresh: Plan = { ...plan, path, params: { ...shared, ...(fields === '' ? {} : { fields }) }, most: looped || level === 'fallback' ? plan.most : 0 };

  const old = file(oldWay(plan));
  const swap = file(oldWay({ ...plan, path }));
  const now = file(newWay(fresh, count));
  return {
    old,
    swap,
    new: now,
    repair: {
      needs: looped ? ['not-empty', 'total-over-one-page', 'two-pages'] : ['not-empty', 'total-over-one-page'],
      usesApproximate: count !== null,
      mustCatch: count === null ? ['item'] : ['item', 'count'],
      // The total is always in our answer, so it is always held against our own count.
      holdsTotal: true,
      patchSha256: hashParts(['one call', filesSha256(old), filesSha256(now)]),
    },
    swapPatchSha256: hashParts(['one call, address only', filesSha256(old), filesSha256(swap)]),
    source: old,
  };
}

/** The sentence for a check of the calls only. It never says anything about the maker's code. */
export function sayCalls({ result, say }: Pick<Verdict, 'result' | 'say'>): string {
  if (result === 'SAME') return `The calls agree. ${NOT_RUN}`;
  return result === 'DIFFERENT' ? `The calls differ. ${NOT_RUN}` : `The calls are not proven. ${say} ${NOT_RUN}`;
}
