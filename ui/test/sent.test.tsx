import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { More } from '../src/calls.ts';
import { Sent } from '../src/steps/Sent.tsx';
import { reach } from './states.ts';

type Facts = NonNullable<More['runStep']['sent']>;

const proofOf = async () => (await reach('film', 'verdict')).flow.state.proof!;
const draw = (proof: Awaited<ReturnType<typeof proofOf>>): string => renderToStaticMarkup(<Sent proof={proof} />);
/** The facts of one side as a person reads them: each name with its value. */
const sides = (markup: string): string[][] => [...markup.matchAll(/<dl>(.*?)<\/dl>/gs)].map(([, side]) => [...side!.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/gs)].map(([, name, value]) => `${name}: ${value!.replace(/<[^>]+>/g, '')}`));

it('shows the old and the new answer side by side, closed until a person opens it', async () => {
  const markup = draw(await proofOf());
  // Closed: the part is there with its name, and a browser shows the rest only after a press.
  expect(markup).toMatch(/^<details class="[^"]*"><summary>What Jira sent<\/summary>/);
  expect(markup).not.toMatch(/<details[^>]*\sopen/);
  expect(markup.match(/<h3>(.*?)<\/h3>/g)).toEqual(['<h3>Old address</h3>', '<h3>New address</h3>']);
  const [old, fresh] = sides(markup);
  expect(old).toEqual([
    'Status: 200',
    'Fields at the top: expand, startAt, maxResults, total, issues',
    'Rows: 50',
    'Shutdown headers: deprecation: @1777593600\nsunset: Sat, 30 Jan 2027 00:00:00 GMT\nlink: &lt;https://developer.atlassian.com/changelog/#CHANGE-3193&gt;; rel=&quot;deprecation&quot;; type=&quot;text/html&quot;',
    'Each request, ms: 412',
    expect.stringMatching(/^Answer hash, as on the receipt: [0-9a-f]{12}$/),
  ]);
  expect(fresh).toEqual([
    'Status: 200',
    'Fields at the top: expand, issues, isLast, nextPageToken',
    'Not in the new answer: startAt, maxResults, total',
    'Rows: 50',
    'Shutdown headers: none',
    'Each request, ms: 388',
    expect.stringMatching(/^Answer hash, as on the receipt: [0-9a-f]{12}$/),
  ]);
});

it('counts what is too much to write out, and says when a name or a value was held back', async () => {
  const proof = await proofOf();
  const old = (proof.reads.old as More['runStep']).sent as Facts;
  old.requests = Array.from({ length: 93 }, (_, n) => ({ status: n === 92 ? 429 : 200, ms: 100 + n }));
  old.others = 2;
  old.headers = [{ name: 'sunset', value: null }];
  old.hash = null;
  const [side] = sides(draw(proof));
  expect(side).toEqual([
    `Status: ${Array.from({ length: 12 }, () => 200).join(', ')}, and 81 more`,
    'Fields at the top: expand, startAt, maxResults, total, issues, 2 not shown',
    'Rows: 50',
    'Shutdown headers: sunset: not shown',
    `Each request, ms: ${Array.from({ length: 12 }, (_, n) => 100 + n).join(', ')}, and 81 more`,
    'Answer hash, as on the receipt: none',
  ]);
});

it('draws every value as plain letters of the person, also when a backend sends page code', async () => {
  const proof = await proofOf();
  const fresh = (proof.reads.new as More['runStep']).sent as Facts;
  const code = '<img src=x onerror=alert(1)>';
  fresh.fields = [code];
  fresh.headers = [{ name: code as 'link', value: code }];
  fresh.hash = code;
  const markup = draw(proof);
  expect(markup).not.toContain('<img');
  expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
  // Each value stands in the mark for the person's own data, so it is never read as our words.
  expect(markup.match(/<dd>(?!<bdi>)/g)).toBeNull();
  expect(markup.match(/<dd><bdi>/g)!.length).toBeGreaterThan(10);
});

it('is not there when no read brought what Jira sent', async () => {
  const proof = await proofOf();
  for (const which of ['old', 'new'] as const) delete (proof.reads[which] as More['runStep']).sent;
  expect(draw(proof)).toBe('');
  // One side alone is shown alone.
  const other = await proofOf();
  delete (other.reads.old as More['runStep']).sent;
  expect(sides(draw(other))).toHaveLength(1);
  expect(draw(other)).not.toContain('Not in the new answer');
});
