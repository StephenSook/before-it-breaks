import { expect, it, vi } from 'vitest';
import { ANNA, bench, prove, rust, sample, type Bench } from './help/app.ts';
import { runStep, type ForReceipt } from '../src/proof/check.ts';
import { factsOf } from '../src/receipt.ts';
import { sentOf } from '../src/proof/sent.ts';

vi.setConfig({ testTimeout: 90_000 });

// What Jira sent, for a person to see in Details: names that Atlassian documents, numbers, and the shutdown headers in
// the forms that we know. Nothing else of an answer may come out of it.

const OLD = '/rest/agile/1.0/board/1/backlog';
const SECRET = 'hunter2';
const MARKUP = '<img src=x onerror=alert(1)>';

/** A check of the sample app whose receipt facts are kept, on a Jira that a test can change. */
async function checked(change?: (answer: Awaited<ReturnType<Bench['ask']>>, path: string) => Awaited<ReturnType<Bench['ask']>>) {
  let ended: ForReceipt | undefined;
  const tools = { ...bench(rust, { items: 101 }), receipt: async (facts: ForReceipt) => ((ended = facts), 'r') };
  const ask = tools.ask;
  if (change) tools.ask = async (request) => change(await ask(request), request.path);
  const done = await prove(tools, { files: sample, args: ['1'] });
  return { ...done, tools, receipt: ended && factsOf(ended, 'test-1') };
}

it('gives the old and the new answer as names and numbers, with the shutdown headers word for word', async () => {
  const done = await checked();
  expect(done.verdict.result).toBe('SAME');
  const [old, fresh] = [done.steps.old?.sent, done.steps.new?.sent];
  expect(old).toMatchObject({
    fields: ['expand', 'startAt', 'maxResults', 'total', 'issues'],
    others: 0,
    rows: 50,
    headers: [
      { name: 'deprecation', value: '@1777593600' },
      { name: 'sunset', value: 'Sat, 30 Jan 2027 00:00:00 GMT' },
      { name: 'link', value: '<https://developer.atlassian.com/changelog/#CHANGE-3193>; rel="deprecation"; type="text/html"' },
    ],
  });
  // The new call sends no total and none of the three headers.
  expect(fresh).toMatchObject({ fields: ['expand', 'issues', 'isLast', 'nextPageToken'], others: 0, rows: 50, headers: [] });
  // One status and one time for each request that the read made of this call, as our own tape has them.
  for (const [sent, step] of [[old, done.steps.old], [fresh, done.steps.new]] as const) {
    expect(sent!.requests.length).toBeGreaterThan(0);
    expect(sent!.requests.length).toBeLessThanOrEqual(step!.run.requests);
    for (const { status, ms } of sent!.requests) expect([status, Number.isInteger(ms) && ms >= 0]).toEqual([200, true]);
  }
  // The same letters as the receipt of this check starts each answer's hash with.
  expect(done.receipt?.old).toMatch(/^[0-9a-f]{24}$/);
  expect([old?.hash, fresh?.hash]).toEqual([done.receipt?.old.slice(0, 12), done.receipt?.new.slice(0, 12)]);
  // No other read brings it, and a reload gets the saved one.
  expect(['swap', 'old2', 'old3', 'swap2'].filter((which) => 'sent' in (done.steps[which as 'swap'] ?? {}))).toEqual([]);
  expect((await runStep(done.tools, ANNA, { proofId: done.proofId, which: 'old' })).sent).toEqual(old);
});

it('lets nothing else of an answer reach the page: no secret and no markup from a field name, a header or a status text', async () => {
  const hostile = await checked((answer, path) => {
    // The old call, the new call and our own count: every answer that holds a list.
    if (!path.includes('/backlog') || !answer.body.includes('"issues"')) return answer;
    const body = JSON.parse(answer.body) as { issues: { id: string }[] };
    const issues = body.issues.map((issue) => ({ ...issue, key: `${SECRET}-KEY`, [`${SECRET}_field`]: MARKUP }));
    return {
      ...answer,
      statusText: `${SECRET} ${MARKUP}`,
      headers: {
        ...answer.headers,
        sunset: `${MARKUP} ${SECRET}`,
        deprecation: `@1777593600 ${SECRET}`,
        link: `<https://developer.atlassian.com/${SECRET}>; rel="deprecation"`,
        [`x-${SECRET}`]: SECRET,
      },
      body: JSON.stringify({ [`${SECRET}_name`]: 1, [MARKUP]: SECRET, ...body, issues, [`${MARKUP}${SECRET}`]: [SECRET] }),
    } as typeof answer;
  });
  const plain = await checked();
  const page = (done: typeof hostile): string => JSON.stringify([done.steps, done.ended]);
  // The look does find what it looks for: a clean answer shows its names and its headers in what the page gets.
  for (const there of ['"sent"', 'startAt', 'Sat, 30 Jan 2027 00:00:00 GMT', 'CHANGE-3193']) expect(page(plain)).toContain(there);
  // The changed answers did come through this check: their odd names were counted and their headers were seen.
  expect(hostile.steps.old?.sent).toMatchObject({
    fields: ['expand', 'startAt', 'maxResults', 'total', 'issues'],
    others: 3,
    rows: 50,
    headers: [{ name: 'deprecation', value: null }, { name: 'sunset', value: null }, { name: 'link', value: null }],
  });
  expect(hostile.steps.new?.sent).toMatchObject({ others: 3, headers: [{ name: 'deprecation', value: null }, { name: 'sunset', value: null }, { name: 'link', value: null }] });
  for (const never of [SECRET, '<img', 'onerror', 'alert(']) expect(page(hostile)).not.toContain(never);
});

it('reads an answer that is no list, a wrong status and a broken body without giving any of their text away', () => {
  const about = () => ({ role: 'old-call' as const });
  const tape = [{ role: 'old-call' as const, status: 410, items: 0, ms: 31.6 }, { role: 'other' as const, status: 200, items: 9, ms: 5 }, { role: 'old-call' as const, status: 99_999, items: -4, ms: Number.NaN }];
  const answer = (status: number, body: string) => ({ request: { method: 'GET', path: OLD, as: 'user' as const }, answer: { status, headers: {}, body } });
  const gone = sentOf('old-call', tape, [answer(410, JSON.stringify({ errorMessages: [`${SECRET} was removed`], errors: {} }))], about, null);
  expect(gone).toEqual({ requests: [{ status: 410, ms: 32 }, { status: 0, ms: 0 }], fields: ['errorMessages', 'errors'], others: 0, rows: 0, headers: [], hash: null });
  for (const body of ['{"issues":[', '[1,2]', '"text"', 'null', '']) expect(sentOf('old-call', tape, [answer(200, body)], about, null)).toMatchObject({ fields: [], others: 0 });
  // A read that never asked this call has nothing to show.
  expect(sentOf('new-call', tape, [], about, null)).toBeUndefined();
});

it('says nothing in a simulated check, because Jira sent nothing', async () => {
  const done = await prove(bench(rust, { items: 101 }), { files: sample, args: ['1'], play410: true });
  expect([done.steps.old, done.steps.new].filter((step) => step && 'sent' in step)).toEqual([]);
});
