import { CHECKER_URL } from '@bib/contracts';
import { wantsAccess } from '../jira/ask.ts';
import { take } from '../store/pack.ts';
import { GRAPH_MS, GRAPH_SAY, graphCopy, type GraphState, type LinkNote } from './graph.ts';
import { issue, issueKey } from './jira.ts';
import type { ReceiptItems } from './work-calls.ts';
import { just, type Delivery } from './work-item.ts';

const PREFIX = 'work:link:';
const BUDGET_MS = 22_000;
const READERS = 3;

interface Candidate {
  key: string;
  link: LinkNote;
  word: string;
  state?: GraphState | 'hidden';
}

/** The title written by receiptLinkOf starts with the verdict. Nothing after it goes to the page. */
async function candidate({ kv, tools }: Delivery, name: string): Promise<Candidate | undefined> {
  const key = name.slice(PREFIX.length);
  if (!name.startsWith(PREFIX) || !issueKey.test(key)) return;
  const link = await take(kv, name, tools.clock()) as LinkNote | undefined;
  if (!link || !Number.isFinite(link.at) || typeof link.url !== 'string' || !link.url.startsWith(CHECKER_URL)) return;
  const word = typeof link.title === 'string' && /^(SAME ANSWER|DIFFERENT ANSWER|NOT PROVEN): /.exec(link.title)?.[1];
  if (word) return { key, link, word };
}

/** The same deadline covers storage, Jira and the graph. Leave time for Forge to return the page. */
async function read(env: Delivery): Promise<ReceiptItems> {
  const { kv, tools, graph } = env;
  const unavailable = { rows: [], left: 0, say: GRAPH_SAY.unavailable };
  if (!graph?.queryKey) return unavailable;

  const end = tools.clock() + BUDGET_MS;
  let stopped = false;
  const remaining = () => stopped ? 0 : end - tools.clock();
  async function each<T>(items: T[], visit: (item: T) => Promise<void>) {
    let next = 0;
    const worker = async () => {
      while (next < items.length && remaining() > 0) await visit(items[next++]!);
    };
    await Promise.all(Array.from({ length: READERS }, worker));
  }

  let selected: Candidate[] | undefined;
  const collect = async () => {
    const keys = await kv.list(PREFIX, 50);
    const notes: Candidate[] = [];
    await each(keys, async name => {
      const note = await candidate(env, name);
      if (note) notes.push(note);
    });
    if (remaining() <= 0) return;
    selected = notes.sort((a, b) => b.link.at - a.link.at).slice(0, 10);
    await each(selected, async row => {
      try {
        const answer = await tools.ask({ method: 'GET', path: issue + '/' + row.key + '?fields=summary' });
        if (answer.status === 403 || answer.status === 404) {
          row.state = 'hidden';
          return;
        }
        if (answer.status !== 200 || remaining() <= 0) return;
        const item = JSON.parse(answer.body) as { key?: unknown; id?: unknown };
        if (item.key !== row.key || typeof item.id !== 'string') return;
        const state = await graphCopy(graph, item.id, row.link, undefined, Math.min(GRAPH_MS, remaining()));
        if (remaining() > 0) row.state = state;
      } catch (error) {
        if (wantsAccess(error)) throw error;
        row.state = 'no-answer';
      }
    });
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
  const visible = selected.filter(row => row.state !== 'hidden');
  if (visible.length && visible.every(row => row.state === 'unavailable')) return unavailable;
  const rows = visible.filter(row => row.state === 'same' || row.state === 'different').map(({ key, word }) => ({ key, word }));
  return { rows, left: visible.length - rows.length };
}

export async function receiptItems(env: Delivery, input: unknown): Promise<ReceiptItems> {
  just(input, []);
  const result = await read(env);
  env.tools.log({ step: 'receipt-items', rows: result.rows.length });
  return result;
}
