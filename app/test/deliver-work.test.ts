import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { CHECKER_URL } from '@bib/contracts';
import { bridgeCalls } from '../../ui/src/calls.ts';
import { Flow } from '../../ui/src/flow.ts';
import { verify, type Fields } from '../src/deliver/jira.ts';
import { receiptLink } from '../src/deliver/document.ts';
import { approveWork, proposeWork, rejectWork, saveRevision } from '../src/deliver/work-item.ts';
import { ownerOf, startProof } from '../src/proof/check.ts';
import { receiptWriter } from '../src/receipt.ts';
import { ANNA, BEN, carryOn, prove, rust, sample, saveApp, shape } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { desk, key, mail, projectId, reply, token } from './deliver-help.ts';

vi.setConfig({ testTimeout: 90_000 });

it('shows the exact target and history first, stores the key before reading back, never logs private text', async () => {
  const { env, tools, input, posts, events, fields } = await desk();
  const { privateKey } = generateKeyPairSync('ed25519');
  tools.receipt = receiptWriter(rust, JSON.stringify({ name: 'local', pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }))!;
  const started = await startProof(tools, ANNA, { ...input, app: 'Test', args: ['1'], level: 'cheap' });
  if (!('proofId' in started)) throw new Error('no proof');
  const { proofId } = started;
  await expect(proposeWork(env, { ...input, proofId })).rejects.toThrow(/finish/i);
  const before = tools.jira.before;
  tools.jira.before = (request, n) => {
    const answer = before?.(request, n);
    if (answer) return answer;
    if (request.path.includes('board/1/backlog') && !request.path.includes('approximate-count')) {
      const rows = Array.from({ length: 101 }, (_, i) => ({ id: String(i), key: 'A-' + i, fields: { summary: mail + token } }));
      const page = { issues: rows.slice(0, request.path.includes('maxResults=5000') ? 101 : 50), maxResults: 50 };
      return { status: 200, headers: {}, body: JSON.stringify(request.path.includes('/agile/') ? { ...page, total: 101 } : { ...page, isLast: true }) };
    }
  };
  const proof = await carryOn(tools, proofId);
  expect(proof.verdict.result).toBe('SAME');
  await saveRevision(env, input.scanId, { kind: 'commit', name: 'abc1234' });
  const draft = await proposeWork(env, { ...input, proofId });
  expect(draft.preview).toMatch(/SAME ANSWER on \d+ \w+ \d+ UTC for commit abc1234/);
  for (const part of ['Space Demo (DEMO)', 'src/backlog.js:5', '/backlog', '30 January 2027', 'header', '2027-01-23', CHECKER_URL, 'approximate', '101', 'We did not run a type check.', 'Ship it to every version your customers still use.', 'count may change']) expect(draft.preview).toContain(part);
  expect(draft.form.title).toBe('Replace a Jira call that stops on 30 Jan 2027 (src/backlog.js:5)');
  expect(draft.form.warning).toContain('count may change');
  expect(draft.form.destination).toContain('Space Demo (DEMO)');
  expect(draft.form.space).toEqual({ id: projectId, key: 'DEMO', name: 'Demo' });
  const blocks = draft.form.description.content;
  expect(blocks.map(b => b.type)).toEqual(['paragraph', 'table', 'paragraph', 'heading', 'orderedList', 'expand', 'expand']);
  expect(blocks[0]).toMatchObject({ content: [
    { text: 'Atlassian stops ' }, { text: 'GET /rest/agile/1.0/board/{boardId}/backlog', marks: [{ type: 'code' }] },
    { text: ' on 30 January 2027. The repaired code gives the same answer on this Jira.' },
  ] });
  expect(draft.preview).toContain('App today | New address without a repair | Repaired | Counted one by one\n101 | no total | 101 | 101');
  expect(blocks[4]?.content).toHaveLength(3);
  expect(blocks.slice(-2)).toMatchObject([{ attrs: { title: 'Where the date comes from' } }, { attrs: { title: 'What we did not check' } }]);
  expect(draft.preview).toContain('We asked Jira as you. We did not ask as the app.');
  expect(draft.preview).not.toMatch(/Line endings|This fixes snapshot/);
  expect(posts).toHaveLength(0);
  const set = tools.kv.set.bind(tools.kv);
  vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
    if (k.startsWith('work:done:')) events.push('saved');
    return set(k, v, opts);
  });
  const press = { proposalId: draft.proposalId };
  expect(await approveWork({ ...env, person: { ...ANNA, scopes: [] } }, press)).toHaveProperty('refused');
  const altered = await tools.store.openReads(proofId);
  altered.swap!.shown = 4641;
  vi.spyOn(tools.store, 'openReads').mockResolvedValueOnce(altered);
  expect(await approveWork(env, press)).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  const results = await Promise.all([approveWork(env, press), approveWork(env, press)]);
  expect(results.filter(r => 'key' in r)).toHaveLength(1);
  expect(results).toContainEqual(expect.objectContaining({ key, say: 'Saved as approved.' }));
  expect(events).toEqual(['post', 'saved', 'read']);
  expect(fields).toMatchObject({ project: { id: projectId }, assignee: { id: ANNA.account }, duedate: '2027-01-23' });
  expect(draft.preview).toContain(String(fields.summary));
  const url = CHECKER_URL + proof.ended.receipt;
  expect(draft.preview.includes(url)).toBe(true);
  expect(fields.summary).toBe(draft.form.title);
  expect(JSON.stringify(fields.description)).toBe(JSON.stringify(draft.form.description));
  expect(posts[0]).toBe(JSON.stringify({ fields }));
  expect(blocks[2]).toMatchObject({ content: [{ type: 'text' }, { type: 'inlineCard', attrs: { url } }] });
  expect(JSON.stringify(fields.description)).toContain('"href":"https://developer.atlassian.com/');
  const retry = await proposeWork(env, { ...input, proofId });
  expect(await approveWork(env, { proposalId: retry.proposalId })).toMatchObject({ key });
  expect(posts).toHaveLength(1);
  expect(tools.jira.log.some(r => r.path.includes('/search'))).toBe(false);
  for (const word of [mail, token]) expect(JSON.stringify([draft, posts, results, tools.lines])).not.toContain(word);
});

it('keeps incomplete links plain and catches a card that lost its fragment after saving', async () => {
  const { tools, fields } = await desk();
  const url = CHECKER_URL + 'A'.repeat(410);
  const description: Fields['description'] = { type: 'doc', version: 1, content: [
    { type: 'paragraph', content: [receiptLink(url)] },
    { type: 'paragraph', content: [receiptLink(CHECKER_URL)] },
    { type: 'paragraph', content: [{ type: 'text', text: url }] },
  ] };
  expect(description.content.map(p => p.content[0]!.type)).toEqual(['inlineCard', 'text', 'text']);
  expect(receiptLink(CHECKER_URL + 'A'.repeat(535))).toMatchObject({ type: 'text', marks: [{ type: 'link' }] });
  const expected = { summary: 'Check', project: { id: projectId }, assignee: { id: ANNA.account },
    issuetype: { id: '9' }, description };
  Object.assign(fields, structuredClone(expected));
  expect((await verify(tools, key, expected)).say).toBe('Saved as approved.');
  const saved = (fields.description as Fields['description']).content[0]!.content[0]!;
  if (saved.type !== 'inlineCard') throw Error('Missing card.');
  saved.attrs.url = CHECKER_URL;
  expect((await verify(tools, key, expected)).say).toBe('Saved but different: description.');
});

it('fixes paging on a moved search without a retirement or due date in the Jira item', async () => {
  const { env, input, fields } = await desk(shape('S14').files);
  const draft = await proposeWork(env, input);
  expect(draft.form.title).toBe('Fix paging for a Jira call that already moved (src/archive.ts:14)');
  expect(draft.preview).toContain('GET /rest/api/3/search/jql');
  expect(draft.preview).toContain('startAt');
  expect(draft.preview).toContain('nextPageToken');
  expect(draft.preview).toContain('No due date.');
  expect(draft.preview).not.toMatch(/stop|retir|May 2025|2025-05|Where the date comes from/i);
  await approveWork(env, { proposalId: draft.proposalId });
  expect(fields).toMatchObject({ summary: draft.form.title, description: draft.form.description });
  expect(fields).not.toHaveProperty('duedate');
});

it('makes a new permission due today and leaves refused repairs actionable', async () => {
  const { env, tools, input, fields } = await desk(shape('S17').files);
  const draft = await proposeWork(env, { ...input, level: 'cheap' });
  expect(draft.preview).toContain('Sites keep the old code');
  await approveWork(env, { proposalId: draft.proposalId });
  expect(fields.duedate).toBe(new Date(tools.clock()).toISOString().slice(0, 10));
  const other = await desk();
  other.tools.engine = { ...rust, repair: () => ({ kind: 'refused', code: 'X5', message: 'Use a different repair.' }) };
  const refused = await proposeWork(other.env, other.input);
  expect(refused.preview).toContain('Use a different repair.');
  expect(refused.preview).toContain('NOT PROVEN');
  expect(await approveWork(other.env, { proposalId: refused.proposalId })).toMatchObject({ key });
});

it('refuses another person, site, space, text, old or cancelled approval and any change of inputs', async () => {
  const { env, as, input, tools, posts } = await desk();
  await expect(proposeWork(as(BEN), input)).rejects.toThrow();
  const { proposalId } = await proposeWork(env, input);
  const press = { proposalId };
  for (const other of [BEN, { ...ANNA, site: 'other' }]) {
    expect(await approveWork(as(other), press)).toHaveProperty('refused');
  }
  for (const extra of [{ preview: 'changed' }, { projectId: '98' }, { patch: 'other' }, { account: BEN.account }]) {
    expect(await approveWork(env, { ...press, ...extra })).toHaveProperty('refused');
  }
  expect(await approveWork({ ...env, version: 'next' }, press)).toHaveProperty('refused');
  await expect(rejectWork(as(BEN), press)).rejects.toThrow();
  await rejectWork(env, press);
  expect(await approveWork(env, press)).toHaveProperty('refused');
  const next = await proposeWork(env, input);
  tools.later(16 * 60_000);
  expect(await approveWork(env, { proposalId: next.proposalId })).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  const fresh = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId: fresh.proposalId })).toMatchObject({ key });
  expect(posts).toHaveLength(1);
});

it('recovers the original key on Try again after a lost approval reply', async () => {
  const { env, input, posts, tools, as } = await desk();
  const draft = await proposeWork(env, input);
  const press = { proposalId: draft.proposalId };
  const rejected = await proposeWork(env, input);
  await rejectWork(env, { proposalId: rejected.proposalId });
  let lost = true;
  const flow = new Flow(bridgeCalls(async (name, raw) => {
    if (name !== 'approveWork') throw new Error(name);
    const result = await approveWork(env, raw);
    if (lost) {
      lost = false;
      throw new Error('Reply lost');
    }
    return result;
  }), { project: null, entries: tools.catalogue.entries });
  flow.state = { ...flow.state, work: { ...draft, at: 'proposed', by: 'you' } };
  await flow.approveWork();
  expect(flow.state.stop?.kind).toBe('failed');
  expect(posts).toHaveLength(1);
  tools.later(90_000);
  expect(await approveWork(env, { proposalId: rejected.proposalId })).toHaveProperty('refused');
  expect(await approveWork(as(BEN), press)).toHaveProperty('refused');
  expect(await approveWork({ ...env, version: 'changed' }, press)).toHaveProperty('refused');
  await flow.retry();
  expect(flow.state.work).toMatchObject({ at: 'made', key });
  expect(posts).toHaveLength(1);
});

it('recomputes the repair before sending even when the proposal itself has not changed', async () => {
  const { env, tools, input, posts } = await desk();
  const { proposalId } = await proposeWork(env, input);
  tools.engine = { ...rust, repair: (files, id) => rust.repair(files, id, 'fallback') };
  expect(await approveWork(env, { proposalId })).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  tools.engine = rust;
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
});

it.each(['changed', 'failed', 'lost'] as const)('reports %s without claiming no write or retrying create', async mode => {
  const d = await desk();
  d.mode[mode] = true;
  const { proposalId } = await proposeWork(d.env, d.input);
  const result = await approveWork(d.env, { proposalId });
  expect(JSON.stringify(result)).toContain(mode === 'changed' ? 'Saved but different' : 'Could not check');
  if (mode === 'changed') expect(JSON.stringify(result)).toMatch(/title.*description.*assignee/);
  d.tools.later(100_000);
  const again = await proposeWork(d.env, d.input);
  await approveWork(d.env, { proposalId: again.proposalId });
  expect(d.posts).toHaveLength(1);
  for (const word of [mail, token]) expect(JSON.stringify([result, d.tools.lines])).not.toContain(word);
});

it('recovers a crash before dispatch when the claim runs out, without deleting a newer claim', async () => {
  const { env, input, posts, tools } = await desk();
  const { proposalId } = await proposeWork(env, input);
  const set = tools.kv.set.bind(tools.kv);
  let crash = true;
  vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
    if (k.startsWith('work:sent:') && crash) { crash = false; throw new Error(token); }
    return set(k, v, opts);
  });
  expect(await approveWork(env, { proposalId })).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  tools.later(100_000);
  const again = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId: again.proposalId })).toMatchObject({ key });
  expect(posts).toHaveLength(1);
});

it('lets Forge ask for access before approval', async () => {
  const d = await desk();
  d.tools.jira.before = () => { throw authenticationError(); };
  await expect(proposeWork(d.env, d.input)).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  expect(d.posts).toHaveLength(0);
});

it.each([400, 401, 403, 404, 413, 429, 'access'])('allows a new preview immediately after %s', async status => {
  const { env, tools, input, posts } = await desk();
  const { proposalId } = await proposeWork(env, input);
  const before = tools.jira.before;
  tools.jira.before = (req, n) => {
    if (req.method !== 'POST') return before?.(req, n);
    if (status === 'access') throw authenticationError();
    return reply(Number(status), { message: token });
  };
  const result = approveWork(env, { proposalId });
  if (status === 'access') await expect(result).rejects.toMatchObject({ name: 'NEEDS_AUTHENTICATION_ERR' });
  else expect(await result).toEqual({ refused: status === 400 ? 'Jira did not take it. Pick another space.' : expect.stringMatching(/^Jira /) });
  expect(tools.kv.keys().some(k => k.startsWith('work:sent:'))).toBe(false);
  tools.jira.before = before;
  expect(await approveWork(env, { proposalId })).toHaveProperty('refused');
  const next = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId: next.proposalId })).toMatchObject({ key });
  expect(posts).toHaveLength(1);
});

it.each([500, 503, 201])('does not repeat a write after an uncertain %i reply', async status => {
  const { env, tools, input, posts } = await desk();
  const before = tools.jira.before;
  tools.jira.before = (req, n) => req.method === 'POST' ? reply(status, {}) : before?.(req, n);
  const press = async () => approveWork(env, { proposalId: (await proposeWork(env, input)).proposalId });
  expect(await press()).toEqual({ refused: expect.stringContaining('Could not check') });
  tools.jira.before = before;
  tools.later(90_000);
  expect(await press()).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
});

it('stops before dispatch when the short claim uses up the clock', async () => {
  const { env, tools, input, posts } = await desk();
  const { proposalId } = await proposeWork(env, input);
  const set = tools.kv.set.bind(tools.kv);
  const spy = vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
    const wrote = await set(k, v, opts);
    if (k.startsWith('work:claim:')) tools.later(16 * 60_000);
    return wrote;
  });
  expect(await approveWork(env, { proposalId })).toHaveProperty('refused');
  expect(posts).toHaveLength(0);
  expect(tools.kv.keys().filter(k => /^work:(claim|sent):/.test(k))).toEqual([]);
  spy.mockRestore();
  const next = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId: next.proposalId })).toMatchObject({ key });
});

it('goes directly from the dispatch fence to Jira', async () => {
  const { env, tools, input, posts } = await desk();
  const { proposalId } = await proposeWork(env, input);
  const set = tools.kv.set.bind(tools.kv);
  const clock = tools.clock;
  let fenced = false;
  vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
    fenced = k.startsWith('work:sent:');
    return set(k, v, opts);
  });
  tools.clock = () => {
    if (fenced && !posts.length) throw new Error('Clock after fence');
    return clock();
  };
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  expect(posts).toHaveLength(1);
});

it.each(['work:done:', 'work:item:'])('keeps the new key through failures saving %s', async prefix => {
  for (const failures of [1, 2]) {
    const { env, tools, input, posts } = await desk();
    const { proposalId } = await proposeWork(env, input);
    const set = tools.kv.set.bind(tools.kv);
    let attempts = 0;
    vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
      if (k.startsWith(prefix) && ++attempts <= failures) throw new Error(token);
      return set(k, v, opts);
    });
    expect(await approveWork(env, { proposalId })).toEqual({ key, say: failures === 1 ? 'Saved as approved.' :
      'Created ' + key + ', but we could not save our note of it. Keep this key.' });
    expect(attempts).toBe(2);
    const retry = await proposeWork(env, input);
    await approveWork(env, { proposalId: retry.proposalId });
    expect(posts).toHaveLength(1);
  }
});

/** A Jira that gives each new item its own key, and answers for the ones that are still there. */
async function counter() {
  const d = await desk();
  const before = d.tools.jira.before;
  const items = new Map<string, unknown>();
  let status = 200;
  d.tools.jira.before = (req, n) => {
    if (req.method === 'POST') {
      const made = 'WORK-' + (41 + items.size);
      items.set(made, (JSON.parse(req.body!) as { fields: object }).fields);
      d.posts.push(req.body!);
      return reply(201, { key: made });
    }
    const asked = /\/issue\/(WORK-\d+)/.exec(req.path)?.[1];
    if (!asked) return before?.(req, n);
    return reply(items.get(asked) === undefined ? 404 : status, { key: asked, fields: items.get(asked) });
  };
  const make = async (person = ANNA, projectId = d.input.projectId) => {
    const scan = await saveApp(d.tools, person, sample);
    const { proposalId } = await proposeWork(d.as(person), { ...scan, projectId });
    return approveWork(d.as(person), { proposalId });
  };
  return { ...d, make, items, answer: (next: number) => void (status = next) };
}
const saved = (made: string) => ({ key: made, say: 'Saved as approved.' });

it('never lets the work item of one person stand in the way of another, or speak of it', async () => {
  const { make, posts, tools } = await counter();
  expect(await make(ANNA)).toEqual(saved('WORK-41'));
  // Ben checks the same code in the same space. He hears nothing about Anna's item, and gets his own.
  expect(await make(BEN)).toEqual(saved('WORK-42'));
  expect(await make(BEN)).toEqual({ key: 'WORK-42', say: 'WORK-42 already covers this call.' });
  expect(tools.jira.log.at(-1)).toMatchObject({ method: 'GET', path: '/rest/api/3/issue/WORK-42', query: 'fields=project' });
  expect(await make(ANNA)).toEqual({ key: 'WORK-41', say: 'WORK-41 already covers this call.' });
  // Another space is another item.
  expect(await make(ANNA, '123')).toEqual(saved('WORK-43'));
  expect(posts).toHaveLength(3);
});

it('makes a new item when the first one is gone, and only then', async () => {
  const { make, posts, items, answer, tools } = await counter();
  await make();
  for (const status of [403, 429, 500]) {
    answer(status);
    expect(await make()).toEqual({ refused: expect.stringContaining('Could not check') });
  }
  answer(200);
  expect(await make()).toMatchObject({ say: 'WORK-41 already covers this call.' });
  expect(posts).toHaveLength(1);
  items.set('WORK-41', undefined);
  tools.later(120_000);
  // Two windows press at the same moment. One makes the new item.
  const two = await Promise.all([make(), make()]);
  expect(two).toContainEqual(saved('WORK-42'));
  for (const one of two) expect(JSON.stringify(one)).toMatch(/WORK-42|in progress/);
  expect(await make()).toEqual({ key: 'WORK-42', say: 'WORK-42 already covers this call.' });
  expect(posts).toHaveLength(2);
});

it('does not send a new item twice when Jira gave no clear answer to it', async () => {
  const { make, tools, items, posts } = await counter();
  await make();
  items.set('WORK-41', undefined);
  tools.later(120_000);
  const before = tools.jira.before;
  let sent = 0;
  tools.jira.before = (req, n) => {
    if (req.method !== 'POST') return before?.(req, n);
    sent++;
    return reply(503, {});
  };
  for (let n = 0; n < 3; n++) {
    expect(await make()).toEqual({ refused: expect.stringContaining('Could not check') });
    tools.later(120_000);
  }
  expect([sent, posts.length]).toEqual([1, 1]);
});

it('gives the key that the item has now when it moved', async () => {
  const { make, tools, posts } = await counter();
  await make();
  const before = tools.jira.before;
  tools.jira.before = (req, n) => req.path.includes('/issue/WORK-41') ? reply(200, { key: 'OTHER-7', fields: {} }) : before?.(req, n);
  expect(await make()).toEqual({ key: 'OTHER-7', say: 'OTHER-7 already covers this call.' });
  expect(posts).toHaveLength(1);
});

it.each([true, false])('uses the local type name and checks required fields (Task available: %s)', async translated => {
  const { env, tools, input, fields, posts } = await desk();
  const before = tools.jira.before;
  const types = [
    { name: 'Child', id: '5', subtask: true },
    { name: 'Needs a team', id: '6', subtask: false },
    { name: 'Story', id: '7', subtask: false },
    ...(translated ? [{ name: 'Aufgabe', untranslatedName: 'Task', id: '8', subtask: false }] : []),
  ];
  tools.jira.before = (req, n) => {
    if (req.path.endsWith('/issuetypes')) return reply(200, { issueTypes: types });
    if (req.path.endsWith('/issuetypes/6')) return reply(200, { fields: [
      ...['summary', 'description', 'assignee', 'duedate'].map(fieldId => ({ fieldId })),
      { fieldId: 'team', required: true },
    ] });
    return before?.(req, n);
  };
  const draft = await proposeWork(env, input);
  expect(draft.preview).toContain(translated ? 'Aufgabe.' : 'Story.');
  expect(await approveWork(env, { proposalId: draft.proposalId })).toMatchObject({ key });
  expect(fields.issuetype).toEqual({ id: translated ? '8' : '7' });
  types.splice(2);
  await expect(proposeWork(env, input)).rejects.toThrow(/space/);
  expect(posts).toHaveLength(1);
});

it('previews the space name and key and stops on a missing or changed space', async () => {
  const { env, tools, input, posts } = await desk();
  const before = tools.jira.before;
  let space = reply(200, { id: projectId, name: 'Demo', key: 'DEMO' });
  tools.jira.before = (req, n) => req.path === '/rest/api/3/project/' + projectId ? space : before?.(req, n);
  const draft = await proposeWork(env, input);
  expect(draft.preview).toContain('Space Demo (DEMO).');
  space = reply(200, { id: projectId, name: 'Changed', key: 'DEMO' });
  expect(await approveWork(env, { proposalId: draft.proposalId })).toHaveProperty('refused');
  for (space of [reply(403, {}), reply(200, { id: projectId, key: 'DEMO' }), reply(200, { id: '42', name: 'Demo', key: 'DEMO' })]) {
    await expect(proposeWork(env, input)).rejects.toThrow();
  }
  expect(posts).toHaveLength(0);
});

it.each(['attributes', 'word', 'link', 'mention', 'mark', 'block'])('checks paragraph text and links after Jira changes %s', async change => {
  const { env, tools, input } = await desk();
  const before = tools.jira.before;
  tools.jira.before = (req, n) => {
    const answer = before?.(req, n);
    if (!answer || !('body' in answer) || !req.path.includes('?fields=summary')) return answer;
    const saved = JSON.parse(answer.body) as { fields: Fields };
    const paragraphs = saved.fields.description.content;
    const first = paragraphs[0]!;
    if (first.type !== 'paragraph' || first.content[0]?.type !== 'text') throw new Error('Missing introduction');
    Object.assign(first, { attrs: { localId: '123' } });
    const text = first.content[0]!.text;
    if (change === 'block') Object.assign(first, { type: 'blockquote' });
    first.content.splice(0, 1, { type: 'text', text: text.slice(0, 3) },
      { type: 'text', text: text.slice(3) + (change === 'word' ? ' edited' : '') });
    if (change === 'mention') Object.assign(first.content[0]!, { type: 'mention' });
    const link = paragraphs.find(p => p.type === 'expand')?.content.flatMap(p => p.content)
      .flatMap(t => t.type === 'text' ? t.marks ?? [] : []).find(mark => mark.type === 'link');
    if (!link) throw new Error('No notice');
    if (change === 'link') link.attrs.href += '#other';
    if (change === 'mark') Object.assign(first.content[0]!, { marks: [{ type: 'strong' }] });
    return reply(200, saved);
  };
  const { proposalId } = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId })).toEqual({ key, say: change === 'attributes' ?
    'Saved as approved.' : 'Saved but different: description.' });
});

it('makes links only from our notice, checker and repository parts', async () => {
  const { env, input, fields } = await desk();
  const url = 'https://github.com/example/sample';
  const foreign = 'https://outside.invalid/file';
  await saveRevision(env, input.scanId, { kind: 'branch', name: 'one\n' + foreign, url });
  const draft = await proposeWork(env, input);
  expect(draft.preview).not.toContain('\n' + foreign);
  await approveWork(env, { proposalId: draft.proposalId });
  expect(JSON.stringify(fields.description)).toContain('"href":"' + url + '"');
  expect(JSON.stringify(fields.description)).not.toContain('"href":"' + foreign);
  const refused = await desk();
  refused.tools.engine = { ...rust, repair: () => ({ kind: 'refused', code: 'X5', message: 'No\r\n' + foreign + '\u2028line' }) };
  const preview = await proposeWork(refused.env, refused.input);
  expect(preview.preview).toContain('No ' + foreign + ' line');
  await approveWork(refused.env, { proposalId: preview.proposalId });
  expect(JSON.stringify(refused.fields.description)).not.toContain('"href":"' + foreign);
  expect(JSON.stringify(refused.fields.description)).toContain('"href":"https://developer.atlassian.com/');
});

it('reports work in progress when two claims straddle a minute', async () => {
  const { env, tools, input, posts } = await desk();
  const first = await proposeWork(env, input);
  const second = await proposeWork(env, input);
  let now = Math.ceil(tools.clock() / 60_000) * 60_000 - 1;
  tools.clock = () => now;
  const set = tools.kv.set.bind(tools.kv);
  let winner;
  let firstClaim = true;
  vi.spyOn(tools.kv, 'set').mockImplementation(async (k, v, opts) => {
    if (firstClaim && k.startsWith('work:claim:')) {
      firstClaim = false;
      now++;
      winner = await approveWork(env, { proposalId: second.proposalId });
    }
    return set(k, v, opts);
  });
  const loser = await approveWork(env, { proposalId: first.proposalId });
  expect(winner).toMatchObject({ key });
  expect(posts).toHaveLength(1);
  expect(loser).toMatchObject({ refused: expect.stringContaining('in progress') });
});

it('takes no simulated check into a work item and still takes a live one', async () => {
  const { env, tools, input, posts } = await desk();
  for (const play410 of [true, false]) {
    const { proofId } = await prove(tools, { files: sample, args: ['1'], play410 });
    const { scanId } = (await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), proofId))!;
    const draft = proposeWork(env, { ...input, scanId, proofId });
    if (play410) await expect(draft).rejects.toThrow('This check was simulated. Run a live check first.');
    else expect((await draft).preview).toContain('Space Demo (DEMO)');
  }
  expect(posts).toHaveLength(0);
});
