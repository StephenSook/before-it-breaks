import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  GRAPH_MS, GRAPH_SAY, QUERY_KEYS, RECEIPT_LINKS, RELATIONSHIP, SETTLE_MS, addReceiptLink, graphCopy, graphSay, liveGraph, receiptLinkOf,
  type Graph,
} from '../src/deliver/graph.ts';
import { panelOf, type PanelView } from '../src/deliver/panel.ts';
import { approveWork, proposeWork, saveRevision, type Delivery } from '../src/deliver/work-item.ts';
import { receiptWriter } from '../src/receipt.ts';
import { put } from '../src/store/pack.ts';
import { prove, rust, sample } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { desk, key, reply } from './deliver-help.ts';

vi.setConfig({ testTimeout: 90_000 });

const cloud = '8690cb29-31d6-462f-93cc-75d37e6e3afa';
/** What the registration of the query gave back for each copy of the app. Only that app can run it, so it is no secret. */
const registered = '818f883c-8cd6-47a3-bd0f-7f30977ed8d2';
const listed = 'd2341070-bc50-4c63-8558-0bc8e227dbb3';
const issueId = '66400';
const item = 'ari:cloud:jira:' + cloud + ':issue/' + issueId;
const url = 'https://beforeitbreaks.vercel.app/r#' + 'A'.repeat(500);
const link = receiptLinkOf({ word: 'SAME ANSWER', method: 'GET', path: '/rest/agile/1.0/board/{boardId}/backlog', planFor: '2027-01-30', url });

type Answer = { status: number; body: string };
interface Asked { query: string; variables: Record<string, unknown>; operationName: string; headers: Record<string, string> }

/** A pretend Teamwork Graph. `answer` sees every question and gives the reply. */
function graphOf(answer: (asked: Asked, index: number) => Answer | Promise<Answer>) {
  const asked: Asked[] = [];
  const graph: Graph = {
    queryKey: registered, cloudId: cloud,
    ask: async (query, variables, operationName, headers) => {
      const question = { query, variables: variables as Record<string, unknown>, operationName, headers };
      asked.push(question);
      return answer(question, asked.length - 1);
    },
  };
  return { graph, asked };
}

const node = (title: string, webUrl: string, relationship = RELATIONSHIP) => ({
  node: { columns: [{ key: 'link', value: { id: item + '-link', data: { __typename: 'JiraWorkItemRemoteLink', title, webUrl, relationship } } }] },
});
const page = (edges: unknown[], next?: string) =>
  reply(200, { data: { customQuery: { edges, pageInfo: { hasNextPage: next !== undefined, endCursor: next ?? null } } } });
const someoneElse = node('Design doc', 'https://example.com/doc', 'mentioned in');

describe('the query', () => {
  it('is the exact text registered for each copy of the app, with a key for the app in the manifest', () => {
    // The hash that /gateway/api/twg/cypher-queries gave back on 15 December 2026 for both apps.
    expect(createHash('sha256').update(RECEIPT_LINKS).digest('hex')).toBe('3ae4598d6c58c23e49348629742ac776ff0c2ce3b22f4b5c2c36b53f53d1b743');
    const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
    const appId = /ari:cloud:ecosystem::app\/([0-9a-f-]{36})/.exec(manifest)![1]!;
    expect(QUERY_KEYS[appId]).toBe(registered);
    expect(Object.keys(QUERY_KEYS).sort()).toEqual(['097fb0b2-e261-4693-84cb-e2b9e42965f2', '19d68ee0-6bcf-4267-b66d-f8e806285716']);
    for (const value of Object.values(QUERY_KEYS)) expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('reads Jira scopes that the manifest asks for, and no others', () => {
    const scopes = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').match(/read:graph:[a-z-]+:[a-z]+/g);
    expect(scopes?.sort()).toEqual(['read:graph:issue-remote-link:jira', 'read:graph:issue:jira']);
    expect(RECEIPT_LINKS).toContain('JiraWorkItem');
    expect(RECEIPT_LINKS).toContain('JiraWorkItemRemoteLink');
  });
});

describe('the link', () => {
  it('names the result, the call and the day it stops, and carries the receipt unchanged', () => {
    expect(link).toEqual({
      globalId: 'before-it-breaks:receipt', url,
      title: 'SAME ANSWER: GET /rest/agile/1.0/board/{boardId}/backlog, stops 30 Jan 2027',
    });
    const undated = receiptLinkOf({ word: 'NOT PROVEN', method: 'GET', path: '/rest/api/2/search', planFor: undefined, url });
    expect(undated.title).toBe('NOT PROVEN: GET /rest/api/2/search');
  });

  it('after a lost answer, counts as not added only what Jira clearly says, and anything unclear as unknown', async () => {
    const readBack = async (status: number, body: unknown) => addReceiptLink({
      ask: async request => {
        if (request.method === 'POST') throw new Error('socket hang up');
        return { status, body: typeof body === 'string' ? body : JSON.stringify(body), headers: {} };
      },
    }, key, link);
    const ours = { id: 10133, globalId: link.globalId, relationship: RELATIONSHIP, object: { url: link.url, title: link.title } };
    expect(await readBack(200, ours)).toBe('added');
    expect(await readBack(200, [ours])).toBe('added');
    // Clear answers that our link is not there as we sent it.
    expect(await readBack(404, { errorMessages: ['none'] })).toBe('not-added');
    expect(await readBack(200, [])).toBe('not-added');
    expect(await readBack(200, [{ ...ours, globalId: 'someone:else' }])).toBe('not-added');
    expect(await readBack(200, { ...ours, object: { url: link.url, title: 'edited by hand' } })).toBe('not-added');
    // Answers that say nothing clear.
    for (const unclear of ['<html>', 'null', {}, { ...ours, object: {} }, { ...ours, object: { url: link.url, title: null } },
      { ...ours, relationship: undefined }, { ...ours, globalId: undefined }, [{ id: 1 }],
      // A list says our link is absent only when every entry in it is a whole link.
      [{ globalId: '' }], [{ globalId: 'someone:else' }], [{ ...ours, globalId: 'someone:else', object: { url: link.url } }],
      [{ ...ours, globalId: 'someone:else' }, { globalId: '' }]]) {
      expect(await readBack(200, unclear)).toBe('unknown');
    }
    expect(await readBack(500, {})).toBe('unknown');
  });

  it('keeps the title on one line of at most 255 characters', () => {
    const long = receiptLinkOf({ word: 'DIFFERENT ANSWER', method: 'GET', path: '/x\n' + String.fromCharCode(0x2028) + '/' + 'y'.repeat(400), planFor: '2027-01-30', url });
    expect(long.title.length).toBeLessThanOrEqual(255);
    expect(long.title).not.toMatch(/[\n\u2028]/);
    expect(long.title.startsWith('DIFFERENT ANSWER: GET /x')).toBe(true);
  });
});

describe('the read back', () => {
  it('asks once, as the person, for the links of this item with our own query, and finds ours', async () => {
    const { graph, asked } = graphOf(() => page([someoneElse, node(link.title, link.url)]));
    expect(await graphCopy(graph, issueId, link)).toBe('same');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      operationName: 'beforeitbreaks_receiptLinks',
      variables: { queryKey: registered, params: { item }, first: 25 },
      headers: { 'X-Query-Context': 'ari:cloud:platform::site/' + cloud },
    });
    expect(asked[0]!.query).toMatch(/query beforeitbreaks_receiptLinks\b[\s\S]*customQuery\(queryKey: \$queryKey/);
    expect(asked[0]!.variables).not.toHaveProperty('after');
  });

  it('logs one line for each read, with why it failed, and never the words or the address of a link', async () => {
    const read = async (answer: () => Answer) => {
      const lines: Record<string, unknown>[] = [];
      const state = await graphCopy(graphOf(answer).graph, issueId, link, line => lines.push(line));
      expect(lines).toHaveLength(1);
      expect(JSON.stringify(lines)).not.toMatch(/SAME ANSWER|beforeitbreaks\.vercel|example\.com|socket hang up/);
      expect(lines[0]).toMatchObject({ step: 'graph', state, pages: expect.any(Number), ms: expect.any(Number) });
      return lines[0]!;
    };
    expect(await read(() => page([someoneElse, node(link.title, link.url)]))).toEqual(expect.not.objectContaining({ why: expect.anything() }));
    expect(await read(() => reply(503, { message: 'https://example.com down' }))).toMatchObject({ state: 'no-answer', why: 'status', status: 503 });
    expect(await read(() => ({ status: 200, body: '<html>' }))).toMatchObject({ state: 'no-answer', why: 'json' });
    expect(await read(() => reply(200, { data: { customQuery: null }, errors: [{ message: 'SAME ANSWER', extensions: { code: 'QUERY_NOT_FOUND' } }, { message: 'x' }] })))
      .toMatchObject({ state: 'no-answer', why: 'errors', codes: 'QUERY_NOT_FOUND,none' });
    expect(await read(() => reply(200, { data: { customQuery: null }, errors: [{ message: 'x', extensions: { code: 'NOT_OWNER' } }] })))
      .toMatchObject({ state: 'unavailable', why: 'errors', codes: 'NOT_OWNER' });
    // A code that is not a plain name is not copied into the log.
    expect(await read(() => reply(200, { errors: [{ message: 'x', extensions: { code: 'https://example.com' } }] }))).toMatchObject({ codes: 'other' });
    expect(await read(() => reply(200, { data: { customQuery: { edges: 'x', pageInfo: { hasNextPage: false } } } }))).toMatchObject({ why: 'shape' });
    expect(await read(() => {
      throw new TypeError('socket hang up');
    })).toMatchObject({ state: 'no-answer', why: 'throw', kind: 'TypeError' });
  });

  it('says different when the graph holds our link with other words or another address', async () => {
    for (const changed of [node(link.title + '!', link.url), node(link.title, link.url.slice(0, -1)), node('SAME ANSWER', 'https://example.com')]) {
      expect(await graphCopy(graphOf(() => page([changed])).graph, issueId, link)).toBe('different');
    }
    // Ours next to a changed copy still counts: the graph has the link we added.
    expect(await graphCopy(graphOf(() => page([node('old', link.url), node(link.title, link.url)])).graph, issueId, link)).toBe('same');
  });

  it('says missing only after every page answered, and never takes another link for ours', async () => {
    expect(await graphCopy(graphOf(() => page([])).graph, issueId, link)).toBe('missing');
    // Somebody else's link to the same receipt is not the one we added.
    expect(await graphCopy(graphOf(() => page([someoneElse, node(link.title, link.url, 'links to')])).graph, issueId, link)).toBe('missing');
  });

  it('follows the next page, and gives no answer when four pages were not enough', async () => {
    const two = graphOf((_, index) => (index === 0 ? page([someoneElse], 'cursor-1') : page([node(link.title, link.url)])));
    expect(await graphCopy(two.graph, issueId, link)).toBe('same');
    expect(two.asked.map(a => a.variables.after)).toEqual([undefined, 'cursor-1']);
    const endless = graphOf((_, index) => page([someoneElse], 'cursor-' + (index + 1)));
    expect(await graphCopy(endless.graph, issueId, link)).toBe('no-answer');
    expect(endless.asked).toHaveLength(4);
  });

  it('gives no answer for every failure, and never calls a failure missing', async () => {
    const failures: (() => Answer)[] = [
      () => reply(200, { data: { customQuery: null }, errors: [{ message: 'QUERY_NOT_FOUND', extensions: { code: 'QUERY_NOT_FOUND' } }] }),
      () => reply(200, { data: { customQuery: { edges: [], pageInfo: { hasNextPage: false } } }, errors: [{ message: 'partial' }] }),
      () => reply(200, { errors: [{ message: 'User is not permitted to query this organization' }] }),
      () => reply(500, { message: 'down' }),
      () => reply(429, {}),
      () => ({ status: 200, body: '<html>' }),
      () => reply(200, { data: { customQuery: { edges: 'x', pageInfo: { hasNextPage: false } } } }),
      () => reply(200, { data: { customQuery: { edges: [{ node: null }], pageInfo: { hasNextPage: false } } } }),
      () => {
        throw new Error('socket hang up');
      },
    ];
    for (const failure of failures) expect(await graphCopy(graphOf(failure).graph, issueId, link)).toBe('no-answer');
  });

  it('logs only a known kind of thrown error, and anything else as other', async () => {
    const kindOf = async (thrown: unknown) => {
      const lines: Record<string, unknown>[] = [];
      await graphCopy(graphOf(() => {
        throw thrown;
      }).graph, issueId, link, line => lines.push(line));
      return lines[0]!.kind;
    };
    expect(await kindOf(new TypeError('x'))).toBe('TypeError');
    expect(await kindOf(Object.assign(new Error('x'), { name: 'FetchError' }))).toBe('FetchError');
    expect(await kindOf(Object.assign(new Error('x'), { name: 'person@example.com' }))).toBe('other');
    expect(await kindOf(Object.assign(new Error('x'), { name: 'Error' + 'x'.repeat(300) }))).toBe('other');
    expect(await kindOf('a thrown text')).toBe('other');
  });

  it('gives no answer for a row that it can not compare in full, and never calls it different or missing', async () => {
    const row = (columns: unknown) => page([{ node: { columns } }]);
    const cell = (data: Record<string, unknown>, key = 'link') => ({ key, value: { id: item + '-link', data: { __typename: 'JiraWorkItemRemoteLink', ...data } } });
    const whole = { title: link.title, webUrl: link.url, relationship: RELATIONSHIP };
    const incomplete = [
      row([]),
      row([cell(whole, 'other')]),
      row([cell({ ...whole, title: null })]),
      row([cell({ ...whole, webUrl: null })]),
      row([cell({ ...whole, relationship: null })]),
      row([cell({ ...whole, title: 7 })]),
      row([cell({ title: link.title, relationship: RELATIONSHIP })]),
    ];
    for (const answer of incomplete) {
      const lines: Record<string, unknown>[] = [];
      expect(await graphCopy(graphOf(() => answer).graph, issueId, link, line => lines.push(line))).toBe('no-answer');
      expect(lines[0]).toMatchObject({ why: 'shape' });
    }
    // The same row in full is read as before.
    expect(await graphCopy(graphOf(() => row([cell(whole)])).graph, issueId, link)).toBe('same');
  });

  it('keeps one deadline for all pages, logs a timeout once, and drops an answer that comes late', async () => {
    const after = <T>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms));
    const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const timed = async (answer: (asked: Asked, index: number) => Promise<Answer>, limitMs: number) => {
      const lines: Record<string, unknown>[] = [];
      const { graph, asked } = graphOf(answer);
      const state = await graphCopy(graph, issueId, link, line => lines.push(line), limitMs);
      await pause(150);
      return { state, lines, asked };
    };
    // No answer at all.
    const never = await timed(() => new Promise(() => undefined), 50);
    expect(never.state).toBe('no-answer');
    expect(never.lines).toEqual([expect.objectContaining({ step: 'graph', state: 'no-answer', why: 'timeout', pages: 0 })]);
    // The first page comes after the deadline with another page to read: nothing more is asked, and its match is dropped.
    const late = await timed(() => after(100, page([node(link.title, link.url)], 'cursor-1')), 50);
    expect(late.state).toBe('no-answer');
    expect(late.asked).toHaveLength(1);
    expect(late.lines).toEqual([expect.objectContaining({ why: 'timeout' })]);
    // Pages that each come in time still share one deadline.
    const slow = await timed((_, index) => after(40, page([someoneElse], 'cursor-' + (index + 1))), 100);
    expect(slow.state).toBe('no-answer');
    expect(slow.asked.length).toBeLessThan(4);
    expect(slow.lines).toEqual([expect.objectContaining({ why: 'timeout' })]);
    // In time, it reads as before.
    const quick = await timed((_, index) => after(10, index === 0 ? page([someoneElse], 'cursor-1') : page([node(link.title, link.url)])), 500);
    expect(quick.state).toBe('same');
    expect(quick.lines).toEqual([expect.objectContaining({ state: 'same', pages: 2 })]);
    expect(GRAPH_MS).toBe(4_000);
  }, 10_000);

  it('treats an answer that came after the deadline as a timeout, even when the timer has not fired yet', async () => {
    const lines: Record<string, unknown>[] = [];
    // The answer is ready only after the deadline, and the timer is late, so the answer wins the race.
    const busy: Graph['ask'] = () => {
      const until = Date.now() + 80;
      while (Date.now() < until) { /* the event loop is held, as on a busy host */ }
      return Promise.resolve(page([node(link.title, link.url)]));
    };
    const state = await graphCopy({ ...graphOf(() => page([])).graph, ask: busy }, issueId, link, line => lines.push(line), 40);
    expect(state).toBe('no-answer');
    expect(lines).toEqual([expect.objectContaining({ state: 'no-answer', why: 'timeout' })]);
  });

  it('says the graph is not available here for a failure that a reload never mends', async () => {
    const failed = (code: string) => () =>
      reply(200, { data: { customQuery: null }, errors: [{ message: 'failed', extensions: { code } }] });
    // The codes that https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/ gives no retry.
    for (const code of ['FEATURE_UNAVAILABLE', 'INSTALLATION_NOT_FOUND', 'NOT_OWNER', 'QUERY_NOT_ACTIVE', 'QUERY_MALFORMED']) {
      expect(await graphCopy(graphOf(failed(code)).graph, issueId, link)).toBe('unavailable');
    }
    // A key still on its way to the graph, and storage that is down for a moment, are worth a reload.
    for (const code of ['QUERY_NOT_FOUND', 'STORAGE_UNAVAILABLE', 'INVALID_REQUEST']) {
      expect(await graphCopy(graphOf(failed(code)).graph, issueId, link)).toBe('no-answer');
    }
    expect(GRAPH_SAY.unavailable).not.toMatch(/reload|minute|again/i);
  });

  it('hands on a request for access, so that Jira can show its own button', async () => {
    const { graph } = graphOf(() => {
      throw authenticationError();
    });
    await expect(graphCopy(graph, issueId, link)).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  });

  it('asks nothing for an item id that is not a Jira number', async () => {
    for (const bad of ['', '66400/x', '0', 'WORK-41']) {
      const { graph, asked } = graphOf(() => page([node(link.title, link.url)]));
      expect(await graphCopy(graph, bad, link)).toBe('no-answer');
      expect(asked).toHaveLength(0);
    }
  });

  it('has one plain sentence for each answer', () => {
    expect(Object.keys(GRAPH_SAY).sort()).toEqual(['different', 'missing', 'no-answer', 'same', 'unavailable']);
    for (const say of Object.values(GRAPH_SAY)) expect(say).toMatch(/^[A-Z][^\n]{10,100}\.$/);
    expect(graphSay('missing', undefined, 0)).toMatch(/^[A-Z][^\n]{10,100}\.$/);
  });

  it('says only what it can check: the graph shows no link that has our words, and has no id to tell ours by', () => {
    // A Teamwork Graph remote link carries no global id, so a link whose words were changed can not be told from
    // somebody else's. The sentences name the words that we look for.
    for (const state of ['missing', 'different'] as const) expect(GRAPH_SAY[state]).toContain(RELATIONSHIP);
  });

  it('says of an older link that the graph did not show it, and that the app may lack permission to read it', () => {
    // A missing permission also gives an empty answer, so "not shown" never means "not there".
    expect(graphSay('missing', undefined, 0)).toBe('Teamwork Graph did not show this receipt. The app may lack permission to read it.');
  });

  it('gives no answer, never unavailable, when the graph limits how often it checks permissions', async () => {
    const lines: Record<string, unknown>[] = [];
    const limited = () => reply(200, { data: { customQuery: null }, errors: [{ message: 'rate limited', extensions: { code: 'PERMISSION_RATE_LIMITED' } }] });
    expect(await graphCopy(graphOf(limited).graph, issueId, link, line => lines.push(line))).toBe('no-answer');
    expect(lines).toEqual([expect.objectContaining({ state: 'no-answer', why: 'errors', codes: 'PERMISSION_RATE_LIMITED', lasting: false })]);
  });

  it('says "yet" only for a link that we added a few minutes ago', () => {
    const now = Date.parse('2026-12-15T18:00:00Z');
    expect(graphSay('missing', now - 30_000, now)).toBe(GRAPH_SAY.missing);
    expect(GRAPH_SAY.missing).toMatch(/\byet\b.*Reload/);
    for (const old of [now - SETTLE_MS, now - 86_400_000, undefined, 'x']) {
      expect(graphSay('missing', old, now)).not.toMatch(/\byet\b|reload|minute/i);
    }
    expect(SETTLE_MS).toBe(5 * 60_000);
    for (const state of ['same', 'different', 'no-answer', 'unavailable'] as const) expect(graphSay(state, undefined, now)).toBe(GRAPH_SAY[state]);
  });
});

describe('the live capability', () => {
  const app = (appId: string) => () => ({ appAri: { appId } });
  it('is there only for a known copy of the app on a known site', () => {
    const ask = vi.fn();
    expect(liveGraph({ cloudId: cloud }, app('19d68ee0-6bcf-4267-b66d-f8e806285716'), ask)).toMatchObject({ cloudId: cloud, queryKey: registered });
    expect(liveGraph({ cloudId: cloud }, app('097fb0b2-e261-4693-84cb-e2b9e42965f2'), ask)?.queryKey).toBe(listed);
    expect(liveGraph({ cloudId: cloud }, app('00000000-0000-4000-8000-000000000000'), ask)).toBeUndefined();
    for (const cloudId of [undefined, '', 'site-1', cloud + '/x']) {
      expect(liveGraph({ cloudId }, app('19d68ee0-6bcf-4267-b66d-f8e806285716'), ask)).toBeUndefined();
    }
    expect(liveGraph({ cloudId: cloud }, () => {
      throw new Error('not in Forge');
    }, ask)).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });
});

type Ours = Extract<PanelView, { is: 'ours' }>;
const ours = (view: PanelView): Ours => {
  if (view.is !== 'ours') throw new Error('Expected our item, got ' + JSON.stringify(view));
  return view;
};

/**
 * How the pretend Jira takes the link: whether it keeps it, what it answers, and whether a read of the link fails.
 * `verify` is what Jira says when the app reads the new item back: that it is in another space, or nothing clear.
 */
interface LinkJira {
  keep: boolean; status: number; lost?: boolean; readFails?: boolean; verify?: 'moved' | 'failed'; noteFails?: boolean;
  mode?: 'normal' | 'late-count' | 'lost-item';
  propertyFailure?: 'refused' | 'lost';
}
const taken = (): LinkJira => ({ keep: true, status: 201 });

/** A work item approved for a finished live check with a receipt, with or without the graph. */
async function approved(withGraph: boolean, jira: LinkJira = taken()) {
  const d = await desk();
  const { tools, env, input, owner } = d;
  const { privateKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }))!;
  if (jira.mode) tools.jira.set(jira.mode);
  const proof = await prove(tools, { files: sample, args: ['1'] });
  const scanId = (await tools.store.openProof(owner, proof.proofId))!.scanId;
  await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url: 'https://github.com/example/sample' });
  const links: { path: string; body: Record<string, unknown> }[] = [];
  /** Every read of our link by its global id. */
  const reads: string[] = [];
  const base = tools.jira.before!;
  tools.jira.before = (request, n) => {
    if (request.method === 'PUT' && jira.propertyFailure) {
      if (jira.propertyFailure === 'lost') throw new Error('Lost reply');
      return reply(403, {});
    }
    if (request.path.split('?')[0]!.endsWith('/remotelink')) {
      if (request.method === 'POST') {
        const sent = { path: request.path, body: JSON.parse(request.body!) as Record<string, unknown> };
        // Jira updates the link with the same global id instead of adding a second one.
        if (jira.keep) links.splice(0, links.length, ...links.filter(l => l.body.globalId !== sent.body.globalId), sent);
        if (jira.lost) throw new Error('socket hang up');
        return reply(jira.status, { id: 10133 });
      }
      reads.push(request.path);
      if (jira.readFails) throw new Error('socket hang up');
      const kept = links.find(l => l.body.globalId === 'before-it-breaks:receipt');
      return kept ? reply(200, { id: 10133, ...kept.body }) : reply(404, { errorMessages: ['No remote link with that global id.'] });
    }
    const answer = base(request, n) as ReturnType<typeof reply> | undefined;
    // Jira gives the number of an item with every read of it.
    if (answer && request.method === 'GET' && request.path.split('?')[0] === '/rest/api/3/issue/' + key) {
      const read = { id: issueId, ...JSON.parse(answer.body) as { fields?: Record<string, unknown> } };
      if (request.path.includes('fields=summary') && jira.verify === 'failed') return reply(503, {});
      if (request.path.includes('fields=summary') && jira.verify === 'moved') read.fields = { ...read.fields, project: { id: '99999' } };
      return { ...answer, body: JSON.stringify(read) };
    }
    return answer;
  };
  const graph = graphOf(() => page(links.map(l => node((l.body.object as { title: string }).title, (l.body.object as { url: string }).url, l.body.relationship as string))));
  // Storage that refuses our note of the link, every time.
  const kv: Delivery['kv'] = jira.noteFails ? {
    get: name => env.kv.get(name),
    set: (name, value, options) => name.startsWith('work:link:') ? Promise.reject(new Error('storage down')) : env.kv.set(name, value, options),
    delete: name => env.kv.delete(name),
  } : env.kv;
  const run: Delivery = withGraph ? { ...env, kv, graph: graph.graph } : env;
  tools.later(1000); // The receipt time must come from the check, not from approval.
  const { proposalId, preview } = await proposeWork(run, { ...input, scanId, proofId: proof.proofId });
  const made = await approveWork(run, { proposalId });
  return { ...d, run, made, proposalId, preview, links, reads, graph, jira, proof, scanId };
}

describe('a work item made with a receipt', () => {
  it.each([
    ['normal', 'SAME'], ['late-count', 'DIFFERENT'], ['lost-item', 'NOT PROVEN'],
  ] as const)('writes the signed result after the receipt link for %s', async (mode, result) => {
    const { tools, proof, made } = await approved(true, { ...taken(), mode });
    const end = await tools.store.openEnd(proof.proofId);
    expect(end?.receipt).toBeTruthy();
    expect(end?.verdict.result).toBe(result);
    expect(made).toEqual({ key, say: 'Saved as approved.' });
    const writes = tools.jira.log.filter(r => r.method !== 'GET');
    expect(writes.map(r => [r.method, r.path])).toEqual([
      ['POST', '/rest/api/3/issue'],
      ['POST', '/rest/api/3/issue/' + key + '/remotelink'],
      ['PUT', '/rest/api/3/issue/' + key + '/properties/before-it-breaks-receipt'],
    ]);
    expect(JSON.parse(writes[2]!.body!)).toEqual({ result, proofId: proof.proofId, checkedAt: end!.at });
  });

  it.each(['refused', 'lost'] as const)('keeps the item and link when the property write is %s', async propertyFailure => {
    const { made, links, posts } = await approved(true, { ...taken(), propertyFailure });
    expect(posts).toHaveLength(1);
    expect(links).toHaveLength(1);
    expect(made).toEqual({ key, say: 'Saved as approved. Jira did not confirm the receipt for the workflow.' });
  });

  it('gets the receipt as a link after the item is made, and the panel reads the same link back from the graph', async () => {
    const { run, made, preview, links, graph, tools } = await approved(true);
    expect(made).toEqual({ key, say: 'Saved as approved.' });
    expect(preview).toContain('Adds the receipt to the item as a link.');
    expect(links).toHaveLength(1);
    expect(links[0]!.path).toBe('/rest/api/3/issue/' + key + '/remotelink');
    const body = links[0]!.body as { globalId: string; relationship: string; object: { url: string; title: string } };
    expect(body.globalId).toBe('before-it-breaks:receipt');
    expect(body.relationship).toBe(RELATIONSHIP);
    expect(body.object.title).toBe('SAME ANSWER: GET /rest/agile/1.0/board/{boardId}/backlog, stops 30 Jan 2027');
    expect(body.object.url).toMatch(/^https:\/\/beforeitbreaks\.vercel\.app\/r#[A-Za-z0-9_-]{390,540}$/);
    // The link goes on only after Jira made the item.
    const posts = tools.jira.log.filter(r => r.method === 'POST').map(r => r.path);
    expect(posts).toEqual(['/rest/api/3/issue', '/rest/api/3/issue/' + key + '/remotelink']);
    const view = ours(await panelOf(run, {}, { key, page: null }));
    expect(view.result?.receipt).toBe(body.object.url);
    expect(view.graph).toEqual({ state: 'same', say: GRAPH_SAY.same });
    expect(graph.asked.at(-1)!.variables).toMatchObject({ params: { item } });
  });

  it('shows what the graph says when the link is not there yet, or was changed in Jira', async () => {
    const { run, links, tools } = await approved(true);
    const saved = [...links];
    links.length = 0;
    expect(ours(await panelOf(run, {}, { key, page: null })).graph).toEqual({ state: 'missing', say: GRAPH_SAY.missing });
    // Five minutes after we added the link, it is not on its way any more.
    tools.later(SETTLE_MS);
    expect(ours(await panelOf(run, {}, { key, page: null })).graph).toEqual({ state: 'missing', say: graphSay('missing', undefined, 0) });
    links.push({ ...saved[0]!, body: { ...saved[0]!.body, object: { ...(saved[0]!.body.object as object), title: 'edited by hand' } } });
    expect(ours(await panelOf(run, {}, { key, page: null })).graph).toEqual({ state: 'different', say: GRAPH_SAY.different });
  });

  it('keeps the item and says so when Jira refuses the link, and then asks the graph nothing', async () => {
    const { run, made, graph, reads } = await approved(true, { keep: false, status: 403 });
    expect(made).toEqual({ key, say: 'Saved as approved. The receipt link was not added.' });
    // A refusal is an answer. Nothing is read back.
    expect(reads).toHaveLength(0);
    const view = ours(await panelOf(run, {}, { key, page: null }));
    expect(view).not.toHaveProperty('graph');
    expect(graph.asked).toHaveLength(0);
  });

  it('reads the link back once when Jira lost its answer or failed, and says what it found', async () => {
    // Jira kept the link, but its answer never came.
    const kept = await approved(true, { keep: true, status: 201, lost: true });
    expect(kept.made).toEqual({ key, say: 'Saved as approved.' });
    expect(kept.reads).toEqual(['/rest/api/3/issue/' + key + '/remotelink?globalId=before-it-breaks%3Areceipt']);
    expect(ours(await panelOf(kept.run, {}, { key, page: null })).graph?.state).toBe('same');
    // Jira kept nothing, and its answer never came.
    const gone = await approved(true, { keep: false, status: 201, lost: true });
    expect(gone.made).toEqual({ key, say: 'Saved as approved. The receipt link was not added.' });
    expect(gone.reads).toHaveLength(1);
    // A failure on Jira's side can still have kept the link, so it is read back too.
    const failed = await approved(true, { keep: false, status: 503 });
    expect(failed.made).toEqual({ key, say: 'Saved as approved. The receipt link was not added.' });
    expect(failed.reads).toHaveLength(1);
  });

  it('says the link may not have been added when the read back fails too, and then asks the graph nothing', async () => {
    const { run, made, reads, graph } = await approved(true, { keep: true, status: 201, lost: true, readFails: true });
    expect(made).toEqual({ key, say: 'Saved as approved. The receipt link may not have been added.' });
    expect(reads).toHaveLength(1);
    expect(ours(await panelOf(run, {}, { key, page: null }))).not.toHaveProperty('graph');
    expect(graph.asked).toHaveLength(0);
  });

  it('says so when the link is on the item but the app could not record it, and then asks the graph nothing', async () => {
    const { run, made, links, graph } = await approved(true, { ...taken(), noteFails: true });
    expect(made).toEqual({ key, say: 'Saved as approved. The receipt link was added, but the app could not record it to check it later.' });
    expect(links).toHaveLength(1);
    expect(ours(await panelOf(run, {}, { key, page: null }))).not.toHaveProperty('graph');
    expect(graph.asked).toHaveLength(0);
  });

  it('adds no link when Jira says the new item is in another space, or gives no clear answer about it', async () => {
    const linkPosts = (tools: Awaited<ReturnType<typeof approved>>['tools']) =>
      tools.jira.log.filter(r => r.method === 'POST' && r.path.endsWith('/remotelink'));
    const moved = await approved(true, { ...taken(), verify: 'moved' });
    expect(moved.made).toEqual({ key, say: 'Saved but different: space. The receipt link was not added.' });
    expect(linkPosts(moved.tools)).toHaveLength(0);
    const unclear = await approved(true, { ...taken(), verify: 'failed' });
    expect(unclear.made).toEqual({ key, say: 'Could not check. Look in Jira before you try again. The receipt link was not added.' });
    expect(linkPosts(unclear.tools)).toHaveLength(0);
    for (const { tools } of [moved, unclear]) expect(tools.jira.log.filter(r => r.method === 'PUT')).toHaveLength(0);
  });

  it('without the graph, adds no link, says nothing about one and shows no graph line', async () => {
    const { run, made, preview, links, tools } = await approved(false);
    expect(made).toEqual({ key, say: 'Saved as approved.' });
    expect(preview).not.toContain('as a link');
    expect(links).toHaveLength(0);
    expect(tools.jira.log.filter(r => r.method === 'POST').map(r => r.path)).toEqual(['/rest/api/3/issue']);
    expect(tools.jira.log.filter(r => r.method === 'PUT')).toHaveLength(1);
    expect(ours(await panelOf(run, {}, { key, page: null }))).not.toHaveProperty('graph');
  });
});

describe('a second approval of the same call', () => {
  const linkPosts = (tools: Awaited<ReturnType<typeof approved>>['tools']) =>
    tools.jira.log.filter(r => r.method === 'POST' && r.path.endsWith('/remotelink'));

  it('recovers the original key without writing the receipt link or property twice', async () => {
    const { run, proposalId, tools } = await approved(true);
    const writes = () => tools.jira.log.filter(r => r.method !== 'GET');
    const first = writes();
    expect(await approveWork(run, { proposalId })).toMatchObject({ key });
    expect(writes()).toEqual(first);
  });

  it('writes no link on the item that the first approval made, and promises none, even when that one lost its link', async () => {
    const first = await approved(true, { keep: false, status: 403 });
    expect(first.made).toEqual({ key, say: 'Saved as approved. The receipt link was not added.' });
    Object.assign(first.jira, taken());
    const { proposalId, preview } = await proposeWork(first.run, { ...first.input, scanId: first.scanId, proofId: first.proof.proofId });
    expect(preview).not.toContain('as a link');
    expect(await approveWork(first.run, { proposalId })).toEqual({ key, say: key + ' already covers this call.' });
    expect(first.tools.jira.log.filter(r => r.method === 'POST' && r.path === '/rest/api/3/issue')).toHaveLength(1);
    expect(linkPosts(first.tools)).toHaveLength(1);
    expect(first.links).toHaveLength(0);
  });

  it('gives the item that replaces a deleted one the link of the new check, whatever the old note says', async () => {
    const first = await approved(true);
    expect(first.links).toHaveLength(1);
    const oldUrl = (first.links[0]!.body.object as { url: string }).url;
    const proof = await prove(first.tools, { files: sample, args: ['1'] });
    const scanId = (await first.tools.store.openProof(first.owner, proof.proofId))!.scanId;
    await saveRevision(first.env, scanId, { kind: 'commit', name: 'b'.repeat(40), url: 'https://github.com/example/sample' });
    // Somebody deleted the item. Jira knows it no longer, until the app makes the new one.
    const inner = first.tools.jira.before!;
    let gone = true;
    first.tools.jira.before = (request, n) => {
      if (gone && request.method === 'GET' && request.path.split('?')[0] === '/rest/api/3/issue/' + key) return reply(404, { errorMessages: ['Issue does not exist'] });
      if (request.method === 'POST' && request.path === '/rest/api/3/issue') gone = false;
      return inner(request, n);
    };
    // The first approval holds its claim on this and the next 30-second slot after a success.
    first.tools.later(61_000);
    const { proposalId, preview } = await proposeWork(first.run, { ...first.input, scanId, proofId: proof.proofId });
    expect(preview).toContain('Adds the receipt to the item as a link.');
    expect(await approveWork(first.run, { proposalId })).toEqual({ key, say: 'Saved as approved.' });
    expect(first.tools.jira.log.filter(r => r.method === 'POST' && r.path === '/rest/api/3/issue')).toHaveLength(2);
    expect(linkPosts(first.tools)).toHaveLength(2);
    const view = ours(await panelOf(first.run, {}, { key, page: null }));
    expect((first.links[0]!.body.object as { url: string }).url).toBe(view.result?.receipt);
    expect(view.result?.receipt).not.toBe(oldUrl);
    expect(view.graph?.state).toBe('same');
  });

  it('promises no link when the item already has it, and adds no second one', async () => {
    const first = await approved(true);
    const { proposalId, preview } = await proposeWork(first.run, { ...first.input, scanId: first.scanId, proofId: first.proof.proofId });
    expect(preview).not.toContain('as a link');
    expect(await approveWork(first.run, { proposalId })).toEqual({ key, say: key + ' already covers this call.' });
    expect(linkPosts(first.tools)).toHaveLength(1);
  });

  it('never puts the receipt of another check on the item', async () => {
    const first = await approved(true, { keep: false, status: 403 });
    Object.assign(first.jira, taken());
    const proof = await prove(first.tools, { files: sample, args: ['1'] });
    const scanId = (await first.tools.store.openProof(first.owner, proof.proofId))!.scanId;
    expect(proof.proofId).not.toBe(first.proof.proofId);
    await saveRevision(first.env, scanId, { kind: 'commit', name: 'b'.repeat(40), url: 'https://github.com/example/sample' });
    const { proposalId, preview } = await proposeWork(first.run, { ...first.input, scanId, proofId: proof.proofId });
    expect(preview).not.toContain('as a link');
    expect(await approveWork(first.run, { proposalId })).toEqual({ key, say: key + ' already covers this call.' });
    expect(linkPosts(first.tools)).toHaveLength(1);
    expect(first.links).toHaveLength(0);
  });
});

describe('the panel and the graph', () => {
  it('asks the graph nothing when our note names another receipt than the one the panel shows', async () => {
    const { run, graph, links, tools } = await approved(true);
    const other = 'https://beforeitbreaks.vercel.app/r#' + 'B'.repeat(500);
    // Our note and the link in Jira both name receipt B, while the item's check has receipt A.
    await put(run.kv, 'work:link:' + key, { ...link, url: other, at: tools.clock() }, { now: tools.clock(), ttlMs: 60_000 });
    links.splice(0, links.length, { path: '', body: { globalId: link.globalId, relationship: RELATIONSHIP, object: { url: other, title: link.title } } });
    const view = ours(await panelOf(run, {}, { key, page: null }));
    expect(view.result?.receipt).not.toBe(other);
    expect(view).not.toHaveProperty('graph');
    expect(graph.asked).toHaveLength(0);
  });

  it('asks the graph nothing when the panel could not show the answer, because the check no longer opens', async () => {
    const { run, graph } = await approved(true);
    // New permissions for the app give the person a new name in our checks, so an older check no longer opens.
    const later: Delivery = { ...run, person: { ...run.person, scopes: ['["read:graph:issue:jira"]'] } };
    const view = ours(await panelOf(later, {}, { key, page: null }));
    expect(view.result).toBeNull();
    expect(view.gone).toBe(true);
    expect(view).not.toHaveProperty('graph');
    expect(graph.asked).toHaveLength(0);
  });

  it('shows the check and no answer from the graph when the graph fails, and logs why', async () => {
    const { run, made, tools } = await approved(true);
    expect(made).toEqual({ key, say: 'Saved as approved.' });
    for (const ask of [async () => reply(500, { message: 'down' }), async () => {
      throw new Error('socket hang up');
    }]) {
      const view = ours(await panelOf({ ...run, graph: { ...run.graph!, ask } }, {}, { key, page: null }));
      expect(view.result?.result).toBe('SAME');
      expect(view.graph).toEqual({ state: 'no-answer', say: GRAPH_SAY['no-answer'] });
    }
    // A site without the feature says so, and never asks the person to reload.
    const off = async () => reply(200, { data: { customQuery: null }, errors: [{ message: 'off', extensions: { code: 'FEATURE_UNAVAILABLE' } }] });
    const view = ours(await panelOf({ ...run, graph: { ...run.graph!, ask: off } }, {}, { key, page: null }));
    expect(view.graph).toEqual({ state: 'unavailable', say: GRAPH_SAY.unavailable });
    expect(tools.lines.filter(line => line.step === 'graph').map(line => line.why)).toEqual(['status', 'throw', 'errors']);
  });

  it('stops waiting for the graph after four seconds, logs it once, and shows the rest of the panel', async () => {
    const { run, tools } = await approved(true);
    let asked = 0;
    const never: Graph['ask'] = () => {
      asked++;
      return new Promise(() => undefined);
    };
    const started = Date.now();
    const view = ours(await panelOf({ ...run, graph: { ...run.graph!, ask: never } }, {}, { key, page: null }));
    expect(Date.now() - started).toBeGreaterThanOrEqual(GRAPH_MS - 50);
    expect(GRAPH_MS).toBe(4_000);
    expect(asked).toBe(1);
    expect(view.result?.result).toBe('SAME');
    expect(view.graph).toEqual({ state: 'no-answer', say: GRAPH_SAY['no-answer'] });
    expect(tools.lines.filter(line => line.step === 'graph')).toEqual([expect.objectContaining({ state: 'no-answer', why: 'timeout' })]);
  }, 15_000);
});
