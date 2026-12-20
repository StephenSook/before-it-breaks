import { wantsAccess } from '../jira/ask.ts';
import { GLOBAL_ID, GRAPH_MS, GRAPH_SAY, graphVerdict } from './graph.ts';
import { issueKey } from './jira.ts';
import type { ReceiptItems } from './work-calls.ts';
import { just, type Delivery } from './work-item.ts';

const LIMIT = 10;
const BUDGET_MS = 22_000;
const READERS = 3;
const JQL = `issue in issuesWithRemoteLinksByGlobalId("${GLOBAL_ID}") ORDER BY created DESC`;

interface Candidate {
  key: string;
  id: string;
  result?: Awaited<ReturnType<typeof graphVerdict>>;
}

/** Jira searches across copies of the app and returns only items this person can open. */
async function search(tools: Delivery['tools']): Promise<Candidate[] | undefined> {
  const body = JSON.stringify({ jql: JQL, fields: ['id', 'key'], maxResults: LIMIT });
  const answer = await tools.ask({ method: 'POST', path: '/rest/api/3/search/jql', body });
  if (answer.status !== 200) return;
  const { issues } = JSON.parse(answer.body) as { issues?: { id?: unknown; key?: unknown }[] };
  if (!Array.isArray(issues)) return;
  const items: Candidate[] = [];
  for (const { id, key } of issues.slice(0, LIMIT)) {
    if (typeof id !== 'string' || typeof key !== 'string' || !issueKey.test(key)) return;
    items.push({ id, key });
  }
  return items;
}

/** The same deadline covers Jira and the graph. Leave time for the page to get the answer. */
async function read({ tools, graph }: Delivery): Promise<ReceiptItems> {
  const unavailable = { rows: [], left: 0, say: GRAPH_SAY.unavailable };
  if (!graph?.queryKey) return unavailable;

  const end = tools.clock() + BUDGET_MS;
  let stopped = false;
  const remaining = () => stopped ? 0 : end - tools.clock();
  let selected: Candidate[] | undefined;
  const collect = async () => {
    const items = await search(tools);
    if (!items) return;
    selected = items;
    let next = 0;
    const worker = async () => {
      while (next < items.length && remaining() > 0) {
        const item = items[next++]!;
        const result = await graphVerdict(graph, item.id, Math.min(GRAPH_MS, remaining()));
        if (remaining() > 0) item.result = result;
      }
    };
    await Promise.all(Array.from({ length: READERS }, worker));
  };

  const unread = { rows: [], left: 0, say: 'Could not read the receipt list. Try again.' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([collect(), new Promise<void>(done => { timer = setTimeout(done, BUDGET_MS); })]);
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return unread;
  } finally {
    stopped = true;
    clearTimeout(timer);
  }

  if (!selected) return unread;
  if (selected.length && selected.every(item => item.result?.state === 'unavailable')) return unavailable;
  const rows = selected.flatMap(({ key, result }) => result?.word ? [{ key, word: result.word }] : []);
  return { rows, left: selected.length - rows.length };
}

export async function receiptItems(env: Delivery, input: unknown): Promise<ReceiptItems> {
  just(input, []);
  const result = await read(env);
  env.tools.log({ step: 'receipt-items', rows: result.rows.length });
  return result;
}
