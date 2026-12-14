import { describe, expect, it, vi } from 'vitest';
import { ownerOf } from '../src/proof/check.ts';
import { hidePath } from '../src/store/hide.ts';
import { ANNA, bench, carryOn, engineFor, prove, start } from './help/app.ts';
import { openedTexts } from './help/open.ts';
import { app, COUNT, NEW, OLD } from './help/small.ts';

// What stays in storage for 90 days. Code can put a text from Jira, here a name, in every place that it fills in itself.

vi.setConfig({ testTimeout: 120_000 });

const ISSUE = 'route`/rest/api/3/issue/${encodeURIComponent(title)}/comment?about=${title}`';
/** Code that carries a name into its query, the address of a failed read, of two changes and of another site, its verb and its answer. */
const leaky = (call: string, count: string) => `
  const title = (await ask(route\`/rest/api/3/myself\`)).displayName;
  const list = await ask(${call});
  const quietly = async (run) => { try { await run(); } catch {} };
  await quietly(() => api.asUser().requestJira(${ISSUE}));
  await quietly(() => api.asUser().requestJira(route\`/rest/api/3/issue/\${title}\`, { method: 'PUT', body: '{}' }));
  await quietly(() => api.asUser().requestJira(route\`/rest/api/3/issue\`, { method: title, body: title }));
  await quietly(() => fetch('https://example.invalid/' + title));
  ${count}
  return { [title]: list.total ?? count, title };`;
const WORD = /A(?: |%20|\+)Person/i;

async function world() {
  const query = (path: string) => path.replace('?fields=summary', '?fields=summary&jql=${"summary ~ " + title}');
  const made = app(leaky(query(OLD), ''), leaky(query(NEW), `const { count } = await ask(${COUNT});`), { mustCatch: { cheap: ['item'] } });
  const tools = bench(engineFor(made));
  tools.jira.before = ({ path }) => (path.includes('/comment') ? { status: 404, headers: {}, body: '{}' } : undefined);
  return { made, tools };
}
const withWord = (dump: string): string[] => openedTexts(dump).filter((text) => WORD.test(text)).map((text) => text.split(' ')[0]!.replace(/[0-9a-f-]{36}/, 'ID'));

describe('an address with a title in it', () => {
  it('is there for the person, and is gone when the check has ended', async () => {
    const { made, tools } = await world();
    let during: string[] = [];
    const { verdict, steps, proofId } = await prove(tools, { files: made.files, args: ['1'], before: (step) => void (step === 'finish' && (during = withWord(tools.kv.dump()))) });
    // The person sees every address as it was.
    expect(verdict).toMatchObject({ result: 'NOT PROVEN', reason: 'tried-to-change-jira', say: expect.stringMatching(/PUT \/rest\/api\/3\/issue\/A Person/) });
    expect(steps.old?.run.failures[0]?.path).toMatch(WORD);
    // The positive control: this search finds the title while the answers are still there, and only in their own place.
    expect(during).toContain('answer:ID:old');
    expect(during.filter((key) => !key.startsWith('answer:'))).toEqual([]);
    expect(withWord(tools.kv.dump())).toEqual([]);

    // What a verdict and a person need is still there.
    const kept = await tools.store.openRead(proofId, 'old');
    const hidden = expect.stringMatching(/^\/rest\/api\/3\/issue\/~[0-9a-f]{8}$/) as string;
    expect(kept?.run.failures).toEqual([{ role: 'other', path: expect.stringMatching(/^\/rest\/api\/3\/issue\/~[0-9a-f]{8}\/comment\?~[0-9a-f]{8}$/), status: 404, kind: 'status' }]);
    expect(kept?.run.wantedWrites.map(({ method, path }) => [method, path])).toEqual([['PUT', hidden], ['OTHER', '/rest/api/3/issue']]);
    expect(kept?.run.refusals).toMatchObject([{ reason: 'other-site', detail: '' }]);
    expect((await tools.store.openEnd(proofId))?.verdict.say).toMatch(/PUT \/rest\/api\/3\/issue\/~[0-9a-f]{8}/);
  });

  it('is only in the part that goes after 30 minutes when nobody ends the check', async () => {
    const { made, tools } = await world();
    const proofId = await start(tools, { files: made.files, args: ['1'] });
    await expect(carryOn(tools, proofId, { before: (step) => { if (step === 'finish') throw new Error('the window was closed'); } })).rejects.toThrow('closed');
    expect(withWord(tools.kv.dump()).length).toBeGreaterThan(3);
    expect(withWord(tools.kv.dump()).filter((key) => !key.startsWith('answer:'))).toEqual([]);
    // And after that time we do not open it any more, also when storage still has it.
    expect((await tools.store.openRead(proofId, 'old'))?.run.failures[0]?.path).toMatch(WORD);
    tools.later(30 * 60_000);
    const { run } = (await tools.store.openRead(proofId, 'old'))!;
    expect(JSON.stringify([run, await tools.store.openAsked(proofId)])).not.toMatch(WORD);
    expect(run.failures).toHaveLength(1);
    expect(await tools.store.openProof(ownerOf(await tools.store.salt(), ANNA), proofId)).toBeDefined();
  });
});

describe('what is left of an address', () => {
  it.each([
    ['/rest/agile/1.0/board/12/backlog?startAt=50', /^\/rest\/agile\/1\.0\/board\/~\w{8}\/backlog\?~\w{8}$/],
    ['/rest/api/3/search/jql?jql=summary~"My plan"', /^\/rest\/api\/3\/search\/jql\?~\w{8}$/],
    ['/rest/api/latest/issue/A-1/comment/3', /^\/rest\/api\/latest\/issue\/~\w{8}\/comment\/~\w{8}$/],
    ['https://example.invalid/My plan', /^~\w{8}\/\/~\w{8}\/~\w{8}$/],
    ['My plan', /^~\w{8}$/],
    ['', /^$/],
  ])('%s', (path, left) => {
    expect(hidePath(path, 'salt')).toMatch(left);
  });

  it('is the same for the same part, and another one in another install', () => {
    const one = hidePath('/rest/api/3/issue/A-1', 'salt');
    expect(hidePath('/rest/api/3/issue/A-1', 'salt')).toBe(one);
    expect(hidePath('/rest/api/3/issue/A-2', 'salt')).not.toBe(one);
    expect(hidePath('/rest/api/3/issue/A-1', 'other')).not.toBe(one);
  });
});
