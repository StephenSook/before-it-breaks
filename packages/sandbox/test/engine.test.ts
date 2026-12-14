import { expect, it } from 'vitest';
import { LIMITS, type Refusal } from '@bib/contracts';
import { openMachine, type Ending } from '../src/engine.ts';
import { loadParts } from '../src/parts.ts';
import { MAX_REFUSALS } from '../src/sizes.ts';
import { entry, fn, NOW } from './helpers.ts';

/** The machine without its thread, so we see what would be sent across. */
async function sent(body: string) {
  const { machine } = await loadParts();
  const [refusals, lines]: [Refusal[], string[]] = [[], []];
  let ended: { ending: Ending; lines: number } | undefined;
  const job = { files: [{ path: 'src/index.js', text: fn(body) }], entry: entry(), args: '[]', now: NOW, seed: 1, limits: LIMITS };
  const running = await openMachine(machine, job, {
    ask: () => {},
    refuse: (refusal) => refusals.push(refusal),
    line: (line) => lines.push(line),
    end: (ending, all) => (ended = { ending, lines: all }),
  });
  running.begin();
  return { refusals, lines, ended };
}

it('sends the first lines and only counts the others', async () => {
  const { lines, ended } = await sent("for (let i = 0; i < 10_000; i++) console.log('line', i); return 1;");
  expect(lines).toHaveLength(LIMITS.maxLog);
  expect(ended).toEqual({ ending: { state: 'ok', tagged: '["n","1"]' }, lines: 10_000 });
});

it('sends each refusal once, and no more than fit in the record', async () => {
  const same = await sent('for (let i = 0; i < 10_000; i++) process.env.TEAM; return 1;');
  expect(same.refusals).toHaveLength(1);
  expect(same.ended?.ending.state).toBe('ok');
  const many = await sent("for (let i = 0; i < 10_000; i++) process.env['A' + i]; return 1;");
  expect(many.refusals).toHaveLength(MAX_REFUSALS);
  expect(many.ended?.ending).toEqual({ state: 'stopped', stoppedBy: 'maxCalls' });
});

it('sends no text that is longer than it has to be', async () => {
  const { refusals, lines } = await sent("const huge = 'x'.repeat(5_000_000); console.log(huge); process.env[huge]; await fetch(huge, { method: huge }).catch(() => {}); return 1;");
  expect(lines[0]?.length).toBeLessThan(1_100);
  expect(refusals).toHaveLength(2);
  for (const refusal of refusals) expect(JSON.stringify(refusal).length).toBeLessThan(1_000);
});
