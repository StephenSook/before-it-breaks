import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { sha256, type DoorAnswer } from '../src/index.ts';
import { MAX_ANSWER_BYTES, MAX_ANSWERS_BYTES, MAX_CALLS_AT_ONCE } from '../src/sizes.ts';
import { answer, box, fn } from './helpers.ts';

const ask = (path: string, options = '{}') => `await api.asUser().requestJira(assumeTrustedRoute(${path}), ${options});`;

describe('the size of a question', () => {
  it('is checked before the question leaves the box', async () => {
    const long = await box(fn(`try { ${ask("'/rest/api/3/search?jql=' + 'x'.repeat(9_000)")} } catch {} return 1;`));
    expect(long.run).toMatchObject({ state: 'ok', refusals: [{ method: 'GET', reason: 'bad-path', detail: 'The path is longer than 8192 characters.' }] });
    expect(long.run.refusals[0]?.path.length).toBeLessThan(400);
    const verb = await box(fn(`${ask("'/rest/api/3/myself'", "{ method: 'GET'.padEnd(5_000, 'X') }")} return 1;`));
    expect(verb.run.refusals).toMatchObject([{ reason: 'write' }]);
    expect([...long.sent, ...verb.sent]).toEqual([]);
  });

  it.each([
    ['a huge path', ask("'/rest/' + 'x'.repeat(30_000_000)")],
    ['a huge verb', ask("'/rest/api/3/myself'", "{ method: 'x'.repeat(30_000_000) }")],
    ['a path and a body that are too large together', ask("'/rest/api/3/search?jql=' + 'x'.repeat(7_000)", "{ method: 'POST', body: 'y'.repeat(60_000) }")],
  ])('ends the run for %s', async (_name, body) => {
    const { run, sent } = await box(fn(body));
    expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'maxRequestBytes' });
    expect(sent).toEqual([]);
  });

  it('lets the largest allowed question through', async () => {
    const path = "'/rest/api/3/search?jql=' + 'x'.repeat(8_192 - 23)";
    const { run, sent } = await box(fn(`${ask(path)} return 1;`));
    expect(run).toMatchObject({ state: 'ok', refusals: [] });
    expect(sent[0]?.path).toHaveLength(8_192);
  });
});

describe('the size of an answer', () => {
  const bytes = (n: number): DoorAnswer => ({ status: 200, headers: {}, body: `"${'x'.repeat(n - 2)}"` });
  const read = (n: number) => fn(`for (let i = 0; i < ${n}; i++) await api.asUser().requestJira(route\`/rest/api/3/issue/\${i}\`); return 1;`);

  it('ends the run when one answer is too large, and keeps its size but not its body', async () => {
    const { run } = await box(read(1), { door: async () => bytes(MAX_ANSWER_BYTES + 1) });
    expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'memBytes', refusals: [{ method: 'GET', path: '/rest/api/3/issue/0', reason: 'limit' }] });
    expect(run.tape).toMatchObject([{ n: 1, status: 200, bytes: MAX_ANSWER_BYTES + 1, bodyValid: false, sha256: sha256('') }]);
    // The control: the largest allowed answer goes through.
    expect((await box(read(1), { door: async () => bytes(MAX_ANSWER_BYTES) })).run).toMatchObject({ state: 'ok', tape: [{ bytes: MAX_ANSWER_BYTES, bodyValid: true }] });
  });

  it('ends the run when all answers together are too large', async () => {
    const each = MAX_ANSWERS_BYTES / 5;
    const enough = await box(read(5), { door: async () => bytes(each) });
    expect(enough.run).toMatchObject({ state: 'ok' });
    const { run } = await box(read(6), { door: async () => bytes(each) });
    expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'memBytes' });
    expect(run.tape).toHaveLength(6);
    expect(run.tape.at(-1)).toMatchObject({ bytes: each, bodyValid: false });
  });

  it('counts the headers too', async () => {
    const link = 'x'.repeat(6_000_000);
    const door = async (): Promise<DoorAnswer> => ({ ...bytes(6_000_000), headers: { link } });
    expect((await box(read(1), { door })).run).toMatchObject({ state: 'stopped', stoppedBy: 'memBytes' });
    // A header that is not passed on does not count either.
    expect((await box(read(1), { door: async () => ({ ...bytes(6_000_000), headers: { 'x-other': link } }) })).run).toMatchObject({ state: 'ok' });
  });

  it('counts an answer as soon as it comes, not when its turn comes', async () => {
    let n = 0;
    const door = async (): Promise<DoorAnswer> => {
      // The first answer never comes, so all the others wait behind it.
      if (n++ === 0) return new Promise(() => {});
      return bytes(MAX_ANSWER_BYTES);
    };
    const { run } = await box(fn('await Promise.all(Array.from({ length: 20 }, (_, i) => api.asUser().requestJira(route`/rest/api/3/issue/${i}`)));'), { door });
    expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'memBytes' });
    expect(n).toBeLessThanOrEqual(MAX_ANSWERS_BYTES / MAX_ANSWER_BYTES + MAX_CALLS_AT_ONCE);
  });

  it('asks one question at a time, unless the code asks together, and then at most four', async () => {
    const most = async (code: string) => {
      let [open, top] = [0, 0];
      const door = async () => {
        top = Math.max(top, ++open);
        await new Promise((done) => setTimeout(done, 5));
        open--;
        return answer({});
      };
      const { run } = await box(fn(code), { door });
      expect(run).toMatchObject({ state: 'ok' });
      expect(run.tape).toHaveLength(20);
      return top;
    };
    expect(await most('for (let i = 0; i < 20; i++) await api.asUser().requestJira(route`/rest/api/3/issue/${i}`); return 1;')).toBe(1);
    expect(await most('await Promise.all(Array.from({ length: 20 }, (_, i) => api.asUser().requestJira(route`/rest/api/3/issue/${i}`))); return 1;')).toBe(4);
    expect(MAX_CALLS_AT_ONCE).toBe(4);
  });

  it('keeps the whole process well under 512 MB with the largest allowed answers', async () => {
    const child = fileURLToPath(new URL('./peak.child.ts', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [child], { env: { ...process.env, NODE_OPTIONS: '' } });
    const { state, tape, before, peak } = JSON.parse(stdout) as { state: string; tape: number; before: number; peak: number };
    console.log(`Peak memory with ${tape} answers of ${MAX_ANSWER_BYTES / 1e6} MB: ${peak} MB for the whole process, ${before} MB before the run (${state}).`);
    expect(tape).toBe(MAX_ANSWERS_BYTES / MAX_ANSWER_BYTES);
    expect(peak).toBeGreaterThan(before);
    expect(peak).toBeLessThan(400);
  });
});
