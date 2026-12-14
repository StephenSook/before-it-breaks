import { expect, it } from 'vitest';
import { LIMITS, type Limits } from '@bib/contracts';
import { box, fn } from './helpers.ts';

const CALL = 'await api.asUser().requestJira(route`/rest/api/3/myself`);';
const SEARCH = (jql: string) => `await api.asUser().requestJira(route\`/rest/api/3/search/jql\`, { method: 'POST', body: JSON.stringify({ jql: ${jql} }) });`;

const bombs: [name: string, body: string, limits: Partial<Limits>, stoppedBy: keyof Limits, before?: string][] = [
  ['an endless loop', 'for (;;);', { cpuMs: 400 }, 'cpuMs'],
  ['a loop that catches everything', 'for (;;) { try { for (;;); } catch {} finally { continue; } }', { cpuMs: 400 }, 'cpuMs'],
  ['an endless chain of promises', 'for (;;) await 0;', { cpuMs: 400 }, 'cpuMs'],
  ['a job that starts the next job', 'const next = () => queueMicrotask(next); next(); await new Promise(() => {});', { cpuMs: 400 }, 'cpuMs'],
  ['a loop before the function runs', '', { cpuMs: 400 }, 'cpuMs', 'for (;;);'],
  ['a regular expression that never ends', "return /^(a+)+$/.test('a'.repeat(60) + 'b');", { cpuMs: 400 }, 'cpuMs'],
  ['an answer that loops when we read it', 'return { then() { for (;;); } };', { cpuMs: 400 }, 'cpuMs'],
  ['an error that loops when we read it', 'throw { get message() { for (;;); } };', { cpuMs: 400 }, 'cpuMs'],
  ['a memory bomb', 'const all = []; for (;;) all.push(new Array(1000).fill(7));', { memBytes: 32e6 }, 'memBytes'],
  ['a memory bomb that catches everything', 'const all = []; for (;;) { try { for (;;) all.push(new Uint8Array(1e6)); } catch {} }', { memBytes: 32e6 }, 'memBytes'],
  ['a memory bomb after a wait', 'await 0; const all = []; for (;;) all.push(new Array(1000).fill(7));', { memBytes: 32e6 }, 'memBytes'],
  ['a memory bomb inside a promise nobody watches', '(async () => { await 0; const all = []; for (;;) all.push({ a: 1 }); })(); return 1;', { memBytes: 32e6 }, 'memBytes'],
  ['one huge block of memory', 'return new Uint8Array(2 ** 30).length;', { memBytes: 32e6 }, 'memBytes'],
  ['one huge text', "return 'x'.repeat(2 ** 29).length;", { memBytes: 32e6 }, 'memBytes'],
  ['a text that doubles', "let s = 'x'; for (;;) s += s;", { memBytes: 32e6 }, 'memBytes'],
  ['too many calls in a row', `for (;;) ${CALL}`, { maxCalls: 5 }, 'maxCalls'],
  ['too many calls at once', 'await Promise.all(Array.from({ length: 50 }, () => api.asUser().requestJira(route`/rest/api/3/myself`)));', { maxCalls: 5 }, 'maxCalls'],
  ['too many timers', 'for (;;) setTimeout(() => {}, 1);', { maxTimers: 20 }, 'maxTimers'],
  ['a timer that starts itself again', 'const again = () => setTimeout(again, 0); again(); return 1;', { maxTimers: 20 }, 'maxTimers'],
  ['a timer that repeats for ever', 'setInterval(() => {}, 1000); return 1;', { maxTimers: 20 }, 'maxTimers'],
  ['a timer that winds itself up', 'const t = setTimeout(() => t.refresh(), 5); return 1;', { maxTimers: 20 }, 'maxTimers'],
  ['a body that is too large', SEARCH("'x'.repeat(2000)"), { maxRequestBytes: 1000 }, 'maxRequestBytes'],
  ['a body that is too large in bytes, not in letters', SEARCH("'€'.repeat(400)"), { maxRequestBytes: 1000 }, 'maxRequestBytes'],
  ['an answer that is too large', "return 'x'.repeat(2000);", { maxResultBytes: 1000 }, 'maxResultBytes'],
  ['an answer that is too large in bytes, not in letters', "return '€'.repeat(400);", { maxResultBytes: 1000 }, 'maxResultBytes'],
  ['an answer that is a list of nothing', 'return new Array(2 ** 32 - 1);', { maxResultBytes: 1000 }, 'maxResultBytes'],
];

it.each(bombs)('stops %s', async (_name, body, limits, stoppedBy, before = '') => {
  const { run, logs, sent } = await box(fn(body, before), { limits });
  expect(run).toMatchObject({ state: 'stopped', stoppedBy });
  expect(run.tagged).toBeUndefined();
  expect(logs).toContain(`STOPPED by ${stoppedBy}`);
  expect(sent.length).toBeLessThanOrEqual(5);
  if (stoppedBy === 'memBytes') expect(run.peakBytes).toBeLessThan(2.5 * 32e6);
  // The same process can go on.
  expect((await box(fn('return 1;'))).value).toBe(1);
});

it('stops a run that waits too long for Jira', async () => {
  const { run } = await box(fn(CALL), { limits: { wallMs: 900 }, door: () => new Promise(() => {}) });
  expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'wallMs' });
  expect((await box(fn(`${CALL} return 1;`), { limits: { wallMs: 10_000 } })).value).toBe(1);
});

// The engine checks its clock between steps of the code. These are single steps that run for hours.
it.each([
  ['join', "return new Array(2 ** 31).join('');"],
  ['sort', 'return [].sort.call({ length: 2 ** 40 });'],
  ['reverse', 'const a = []; a.length = 2 ** 32 - 1; return a.reverse();'],
  ['copyWithin', 'return [].copyWithin.call({ length: 2 ** 53 - 1 }, 0, 1);'],
])('ends the thread when one step of the engine does not end: %s', async (_name, body) => {
  const started = performance.now();
  const { run } = await box(fn(body), { limits: { cpuMs: 300 } });
  expect(run).toMatchObject({ state: 'stopped', stoppedBy: 'cpuMs' });
  expect(run.cpuMs).toBeGreaterThanOrEqual(300);
  expect(performance.now() - started).toBeLessThan(8_000);
  expect((await box(fn('return 1;'))).value).toBe(1);
});

it('lets the same kinds of work through when they stay inside the limits', async () => {
  const { run, value } = await box(
    fn(`
      let n = 0;
      for (let i = 0; i < 2e6; i++) n += i % 7;
      const bytes = new Uint8Array(8 * 1024 * 1024).fill(1);
      for (let i = 0; i < 100; i++) await new Promise((done) => setTimeout(done, 60_000));
      for (let i = 0; i < 20; i++) ${CALL}
      ${SEARCH("'x'.repeat(60_000)")}
      return [n, bytes.length, 'x'.repeat(1_900_000).length, /^(a+)+$/.test('a'.repeat(10) + 'b'), [3, 1, 2].sort().reverse().join('')];`),
  );
  expect(run.state).toBe('ok');
  expect(value).toEqual([5999995, 8388608, 1_900_000, false, '321']);
});

it('can make a limit tighter, never looser', async () => {
  const { run } = await box(fn(`for (;;) ${CALL}`), { limits: { maxCalls: 1e9 } });
  expect(run.stoppedBy).toBe('maxCalls');
  expect(run.tape).toHaveLength(LIMITS.maxCalls);
});

it('keeps the first lines the code printed and counts the rest', async () => {
  const { logs, value } = await box(fn("for (let i = 0; i < 100; i++) console.log('line', i, { secret: 1 }, () => 1); return 1;"), { limits: { maxLog: 3 } });
  expect(value).toBe(1);
  expect(logs).toEqual([
    'PRINTED log: line 0 [Object] [function]',
    'PRINTED log: line 1 [Object] [function]',
    'PRINTED log: line 2 [Object] [function]',
    'PRINTED 97 more lines that we did not keep',
  ]);
});

it('says how many lines it did not keep, without sending them all to us', async () => {
  const { logs, value } = await box(fn("for (let i = 0; i < 100_000; i++) console.log('line', i); return 1;"));
  expect(value).toBe(1);
  expect(logs).toHaveLength(LIMITS.maxLog + 1);
  expect(logs.at(-1)).toBe(`PRINTED ${100_000 - LIMITS.maxLog} more lines that we did not keep`);
});

it.each([
  ['promises that fail with nobody to catch them', "for (let i = 0; i < 1e6; i++) Promise.reject(i); return 1;", 'memBytes'],
  ['different settings that we do not have', "for (let i = 0; i < 1e6; i++) process.env['A' + i]; return 1;", 'maxCalls'],
] as const)('stops a flood of %s before it fills the thread', async (_name, body, stoppedBy) => {
  const { run } = await box(fn(body));
  expect(run).toMatchObject({ state: 'stopped', stoppedBy });
  expect(run.refusals.length).toBeLessThanOrEqual(500);
  expect(run.peakBytes).toBeLessThan(60e6);
  expect((await box(fn("for (let i = 0; i < 200; i++) process.env['A' + i]; return 1;"))).run).toMatchObject({ state: 'ok' });
});

it('counts the same missing thing once, however often the code reads it', async () => {
  const { run } = await box(fn('for (let i = 0; i < 100_000; i++) process.env.TEAM; return 1;'));
  expect(run).toMatchObject({ state: 'ok', refusals: [{ detail: 'process.env.TEAM' }] });
});

// Each of these copies a huge text to our side of the thread, if it is copied before it is measured.
it.each([
  ['an option for a number in words', "try { new Intl.NumberFormat('en', { currency: huge + i }); } catch {}"],
  ['a place', "try { new Intl.NumberFormat(huge + i); } catch {}"],
  ['a text to compare', "try { (huge + i).localeCompare('a'); } catch {}"],
  ['a text to change', "try { (huge + i).toLocaleUpperCase(); } catch {}"],
  ['a list in words', "try { new Intl.ListFormat('en').format([huge + i]); } catch {}"],
  ['a line', 'console.log(huge + i);'],
  ['a setting', 'process.env[huge + i];'],
  ['a verb', "await api.asUser().requestJira(route`/rest/a`, { method: (huge + i).slice(0, 60_000) }).catch(() => {});"],
])('does not copy %s of 8 MB out of the box', async (_name, body) => {
  const { run } = await box(fn(`const huge = 'x'.repeat(8_000_000); for (let i = 0; i < 40; i++) { ${body} } return 1;`));
  // 40 copies of 8 MB would take the thread's whole 192 MB and more time than this.
  expect(run.state).toBe('ok');
  expect(run.cpuMs).toBeLessThan(4_000);
});

it('refuses a text that is too long for the languages by name, and does not answer it wrongly', async () => {
  const { run } = await box(fn("try { 'x'.repeat(300_000).localeCompare('a'); } catch {} try { 'x'.repeat(300_000).toLocaleUpperCase(); } catch {} return 1;"));
  expect(run.refusals).toMatchObject([{ reason: 'missing-part', detail: 'Intl with more than 200000 characters' }]);
  const fine = await box(fn("return ['x'.repeat(90_000).localeCompare('y'), 'x'.repeat(190_000).toLocaleUpperCase().length];"));
  expect(fine.value).toEqual([-1, 190_000]);
  expect(fine.run.refusals).toEqual([]);
});
