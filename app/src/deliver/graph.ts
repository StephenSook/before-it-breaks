import { CHECKER_URL } from '@bib/contracts';
import api, { getAppContext } from '@forge/api';
import { wantsAccess } from '../jira/ask.ts';
import type { Tools } from '../proof/check.ts';
import { issue, oneLine } from './jira.ts';

// Puts the receipt of a finished check on its work item as a Jira link, and reads that link back from Teamwork Graph as
// the person who looks. Jira hands its links to the graph by itself, so nothing here writes to the graph directly.
// https://developer.atlassian.com/platform/teamwork-graph/api-reference/relationship-types/jira-work-item-links-jira-work-item-remote-link/

/** How Jira groups the link on the work item. Only a link with these words can be ours. */
export const RELATIONSHIP = 'Before It Breaks receipt';

/** One receipt link per work item. Jira updates the link with this id instead of adding a second one. */
export const GLOBAL_ID = 'before-it-breaks:receipt';

/**
 * The links of one work item. Atlassian lets a new app run only Cypher that was registered for it ahead of time:
 * https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/
 * This text was registered on 15 December 2026 for both copies of the app. One changed letter needs new keys.
 */
export const RECEIPT_LINKS =
  'MATCH (item:JiraWorkItem {ari: $item})-[:jira_work_item_links_jira_work_item_remote_link]->(link:JiraWorkItemRemoteLink) RETURN link';

/** The key of `RECEIPT_LINKS` for each copy of the app. Only the app that a key belongs to may run it. */
export const QUERY_KEYS: Readonly<Record<string, string>> = {
  '19d68ee0-6bcf-4267-b66d-f8e806285716': '818f883c-8cd6-47a3-bd0f-7f30977ed8d2',
  '097fb0b2-e261-4693-84cb-e2b9e42965f2': 'd2341070-bc50-4c63-8558-0bc8e227dbb3',
};

/** An operation name must look like `company_operation`, or the graph fails with HTTP 200. */
const OPERATION = 'beforeitbreaks_receiptLinks';
const QUERY = `query ${OPERATION}($queryKey: String!, $params: CypherRequestParams, $first: Int, $after: String) {
  customQuery(queryKey: $queryKey, queryParams: $params, first: $first, after: $after) {
    edges { node { columns { key value { ... on CypherQueryResultNode { data { __typename ... on JiraWorkItemRemoteLink { title webUrl relationship } } } } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
/** 25 links a page is the most the graph gives. A work item that we made has one or two. */
const PAGE = 25;
const PAGES = 4;

export interface Graph {
  /** Asks Teamwork Graph as the person who looks. It never runs as the app. */
  ask(query: string, variables: object, operationName: string, headers: Record<string, string>): Promise<{ status: number; body: string }>;
  queryKey: string;
  cloudId: string;
}

export interface ReceiptLink {
  globalId: string;
  title: string;
  url: string;
}

/** Our note of the link that we added, with when we added it, in milliseconds since 1970. */
export interface LinkNote extends ReceiptLink {
  at: number;
}

/**
 * What the graph holds for the link that we added. `missing` comes only after every page answered: a permission that the
 * graph lacks also gives empty pages, so it means "not shown to you", never "not there". `unavailable` is a failure that a
 * reload never mends, such as a site without the feature.
 *
 * A remote link in the graph has no global id, so a link whose words were changed can not be told from somebody else's
 * link. A link counts only by its words, and the sentences say so.
 */
export type GraphState = 'same' | 'different' | 'missing' | 'no-answer' | 'unavailable';

export const GRAPH_SAY: Readonly<Record<GraphState, string>> = {
  same: 'Teamwork Graph has this receipt. We read it back as you.',
  different: 'Teamwork Graph has a ' + RELATIONSHIP + ' link here, with other words or another address.',
  missing: 'Teamwork Graph shows no ' + RELATIONSHIP + ' link here yet. Reload in a minute.',
  'no-answer': 'Teamwork Graph gave no answer. Reload in a minute.',
  unavailable: 'Teamwork Graph is not available to this app on this site.',
};

/** After this long, a link that we added and that the graph does not show is not on its way. Jira hands it on in seconds. */
export const SETTLE_MS = 5 * 60_000;

/**
 * The sentence for what the graph holds. "Yet" only while the link that we added is new. A note with no time is old.
 * A missing permission also gives an empty answer, so for an older link it says that, never that the link is gone.
 */
export function graphSay(state: GraphState, addedAt: unknown, now: number): string {
  if (state !== 'missing' || typeof addedAt === 'number' && now - addedAt < SETTLE_MS) return GRAPH_SAY[state];
  return 'Teamwork Graph did not show this receipt. The app may lack permission to read it.';
}

/**
 * The failures of a query that have no retry: the graph, the app's installation or our query is not there for the
 * caller. https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/ lists each code.
 */
const LASTING = new Set(['FEATURE_UNAVAILABLE', 'INSTALLATION_NOT_FOUND', 'NOT_OWNER', 'QUERY_NOT_ACTIVE', 'QUERY_MALFORMED']);

const DAY = /^\d{4}-\d\d-\d\d$/;
const MAX_TITLE = 255;

/** The link that goes on the work item: the result, the call and the day it stops, and the receipt itself. */
export function receiptLinkOf({ word, method, path, planFor, url }: { word: string; method: string; path: string; planFor: string | null | undefined; url: string }): ReceiptLink {
  const time = planFor && DAY.test(planFor) ? Date.parse(planFor) : NaN;
  const stops = Number.isFinite(time)
    ? ', stops ' + new Date(time).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const head = [...oneLine(word + ': ' + method + ' ' + path)];
  const room = MAX_TITLE - stops.length;
  const title = (head.length > room ? head.slice(0, room - 3).join('') + '...' : head.join('')) + stops;
  return { globalId: GLOBAL_ID, title, url };
}

/** What became of the link: Jira kept it as we sent it, Jira did not, or nobody can tell. */
export type LinkOutcome = 'added' | 'not-added' | 'unknown';

const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/**
 * Adds the link to the work item as the person. Jira updates it on a second try. When Jira's answer is lost, or is a
 * failure on Jira's side, Jira may still have kept the link, so the link is read back once before we say anything.
 */
export async function addReceiptLink(tools: Pick<Tools, 'ask'>, key: string, link: ReceiptLink): Promise<LinkOutcome> {
  const body = JSON.stringify({ globalId: link.globalId, relationship: RELATIONSHIP, object: { url: link.url, title: link.title } });
  try {
    const answer = await tools.ask({ method: 'POST', path: issue + '/' + key + '/remotelink', body });
    if (answer.status === 200 || answer.status === 201) return 'added';
    // Jira refused it, so it kept nothing.
    if (answer.status >= 400 && answer.status < 500) return 'not-added';
  } catch {
    // The item is already made. A lost answer must not turn that into a failure.
  }
  return readBack(tools, key, link);
}

/**
 * Reads our link on the item once, by its global id. Only the link exactly as we sent it counts as added. Only a clear
 * answer counts as not added: Jira has no link with that id, or it has the link in full with other words or another
 * address. An answer that can not be read in full is unknown.
 */
async function readBack(tools: Pick<Tools, 'ask'>, key: string, link: ReceiptLink): Promise<LinkOutcome> {
  let found: unknown;
  try {
    const answer = await tools.ask({ method: 'GET', path: issue + '/' + key + '/remotelink?globalId=' + encodeURIComponent(link.globalId) });
    if (answer.status === 404) return 'not-added';
    if (answer.status !== 200) return 'unknown';
    found = JSON.parse(answer.body);
  } catch {
    return 'unknown';
  }
  // Jira gives one link for a global id. A list is read the same way, and a list of whole links without ours is a no.
  // A whole link has a global id that is not empty, and an address and a title.
  const rows = (Array.isArray(found) ? found : [found]).map(objectOf);
  const whole = (one: Record<string, unknown> | undefined) => {
    const object = objectOf(one?.object);
    return typeof one?.globalId === 'string' && one.globalId !== '' && typeof object?.url === 'string' && typeof object.title === 'string';
  };
  const ours = rows.find(one => one?.globalId === link.globalId);
  if (!ours) return Array.isArray(found) && rows.every(whole) ? 'not-added' : 'unknown';
  const object = objectOf(ours.object);
  if (typeof ours.relationship !== 'string' || typeof object?.url !== 'string' || typeof object.title !== 'string') return 'unknown';
  return ours.relationship === RELATIONSHIP && object.url === link.url && object.title === link.title ? 'added' : 'not-added';
}

type Found = { title: string; webUrl: string; relationship: string };
type Page = { links: Found[]; next: string | undefined };
/** Why a page gave no links. Only plain names and numbers, never text that the graph sent. */
type Failure = { why: 'status'; status: number } | { why: 'json' | 'shape' } | { why: 'errors'; codes: string; lasting: boolean };
type LogLine = Record<string, string | number | boolean>;

/** The code of one graph error when it is a plain name. Anything else is not copied into a log. */
function codeOf(error: unknown): string {
  const code = objectOf(objectOf(error)?.extensions)?.code;
  if (code === undefined) return 'none';
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? code : 'other';
}

/** The kinds of thrown error that a log may name. Any other name could carry text, so it is logged as `other`. */
const KINDS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError', 'TimeoutError', 'FetchError']);
const kindOf = (error: unknown) => (error instanceof Error && KINDS.has(error.name) ? error.name : 'other');

/**
 * One page of links, or why there is none. The graph sends errors with HTTP 200, with the code of each one in
 * `extensions.code`.
 */
function pageOf({ status, body }: { status: number; body: string }): Page | Failure {
  if (status !== 200) return { why: 'status', status };
  let reply;
  try {
    reply = objectOf(JSON.parse(body));
  } catch {
    return { why: 'json' };
  }
  if (!reply) return { why: 'json' };
  if (reply.errors !== undefined && !(Array.isArray(reply.errors) && reply.errors.length === 0)) {
    const codes = Array.isArray(reply.errors) ? reply.errors.map(codeOf) : ['other'];
    return { why: 'errors', codes: codes.slice(0, 5).join(','), lasting: codes.some(code => LASTING.has(code)) };
  }
  const connection = objectOf(objectOf(reply.data)?.customQuery);
  const info = objectOf(connection?.pageInfo);
  if (!connection || !Array.isArray(connection.edges) || typeof info?.hasNextPage !== 'boolean') return { why: 'shape' };
  const links: Found[] = [];
  for (const edge of connection.edges) {
    // Each row is the one column that the query returns, `link`.
    const columns = objectOf(objectOf(edge)?.node)?.columns;
    if (!Array.isArray(columns) || columns.length === 0) return { why: 'shape' };
    for (const column of columns) {
      const cell = objectOf(column);
      const data = objectOf(objectOf(cell?.value)?.data);
      if (cell?.key !== 'link' || data?.__typename !== 'JiraWorkItemRemoteLink') return { why: 'shape' };
      const { title, webUrl, relationship } = data;
      // Atlassian lets each of these be null. A row that can not be compared in full is no answer, never a difference.
      if (typeof title !== 'string' || typeof webUrl !== 'string' || typeof relationship !== 'string') return { why: 'shape' };
      links.push({ title, webUrl, relationship });
    }
  }
  if (!info.hasNextPage) return { links, next: undefined };
  return typeof info.endCursor === 'string' && info.endCursor !== '' ? { links, next: info.endCursor } : { why: 'shape' };
}

/** The longest that a read of the graph may take, for all its pages together. Whatever is waiting for it waits too. */
export const GRAPH_MS = 4_000;
const LATE = Symbol('late');

/** The work item panel compares the graph link with the one we added. */
export function graphCopy(
  graph: Graph, issueId: string, link: Pick<ReceiptLink, 'title' | 'url'>, log?: (line: LogLine) => void, limitMs = GRAPH_MS,
): Promise<GraphState> {
  return readLinks(graph, issueId, found => found.webUrl === link.url && found.title === link.title, limitMs, log);
}

/** The list has no saved copy to compare. Only the verdict at the start of a graph title goes to the page. */
export async function graphVerdict(graph: Graph, issueId: string, limitMs: number) {
  let word: string | undefined;
  const state = await readLinks(graph, issueId, ({ webUrl, title }) => {
    if (!webUrl.startsWith(CHECKER_URL)) return false;
    word = /^(SAME ANSWER|DIFFERENT ANSWER|NOT PROVEN)\b/.exec(title)?.[1];
    return word !== undefined;
  }, limitMs);
  return { state, word };
}

/** Read as the person until a receipt matches. All pages share one deadline. Drop any late answer. */
async function readLinks(
  graph: Graph, issueId: string, matches: (link: Found) => boolean, limitMs: number, log?: (line: LogLine) => void,
): Promise<GraphState> {
  const started = Date.now();
  const deadline = started + limitMs;
  let pages = 0;
  // One line for each read, so that a failure is never silent. It holds no text from the work item or the graph.
  const end = (state: GraphState, failure?: Failure | LogLine) => {
    log?.({ step: 'graph', state, pages, ms: Date.now() - started, ...failure });
    return state;
  };
  if (!/^[1-9]\d{0,18}$/.test(issueId)) return end('no-answer', { why: 'id' });
  const params = { item: 'ari:cloud:jira:' + graph.cloudId + ':issue/' + issueId };
  const headers = { 'X-Query-Context': 'ari:cloud:platform::site/' + graph.cloudId };
  let after: string | undefined;
  let changed = false;
  for (let read = 0; read < PAGES; read++) {
    const left = deadline - Date.now();
    if (left <= 0) return end('no-answer', { why: 'timeout' });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let answer;
    try {
      answer = await Promise.race([
        graph.ask(QUERY, { queryKey: graph.queryKey, params, first: PAGE, ...(after ? { after } : {}) }, OPERATION, headers),
        new Promise<typeof LATE>(resolve => {
          timer = setTimeout(() => resolve(LATE), left);
        }),
      ]);
    } catch (error) {
      if (wantsAccess(error)) throw error;
      return end('no-answer', { why: 'throw', kind: kindOf(error) });
    } finally {
      clearTimeout(timer);
    }
    // A timer can fire late on a busy host, so an answer that won the race can still have come after the deadline.
    if (answer === LATE || Date.now() >= deadline) return end('no-answer', { why: 'timeout' });
    pages++;
    const page = pageOf(answer);
    if ('why' in page) return end(page.why === 'errors' && page.lasting ? 'unavailable' : 'no-answer', page);
    for (const found of page.links) {
      if (found.relationship !== RELATIONSHIP) continue;
      if (matches(found)) return end('same');
      changed = true;
    }
    if (page.next === undefined) return end(changed ? 'different' : 'missing');
    after = page.next;
  }
  return end('no-answer', { why: 'pages' });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const askAsUser: Graph['ask'] = async (query, variables, operationName, headers) => {
  const answer = await api.asUser().requestTeamworkGraph(query, variables, operationName, undefined, headers);
  return { status: answer.status, body: await answer.text() };
};

/** The graph for a copy of the app that has its query registered, on a site that Forge names. Otherwise none. */
export function liveGraph(
  context: { cloudId?: unknown },
  app?: () => { appAri: { appId: string } },
  ask: Graph['ask'] = askAsUser,
): Graph | undefined {
  const { cloudId } = context;
  if (typeof cloudId !== 'string' || !UUID.test(cloudId)) return undefined;
  let appId;
  // The app context is read only here, after the site check, and inside the try: a page call with no site never
  // touches it, and a runtime that can not give it means no graph, never a failed call.
  try {
    appId = (app ?? getAppContext)().appAri.appId;
  } catch {
    return undefined;
  }
  const queryKey = Object.hasOwn(QUERY_KEYS, appId) ? QUERY_KEYS[appId] : undefined;
  return queryKey ? { ask, queryKey, cloudId } : undefined;
}
