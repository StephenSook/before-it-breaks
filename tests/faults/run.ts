import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Tagged } from '@bib/contracts';
import type { AskJira } from '../../app/src/jira/ask.ts';
import type { ProofEngine } from '../../app/src/proof/engine.ts';
import { filesSha256, sha256 } from '../../app/src/proof/hash.ts';
import { bench, diffOf, prove, rust, shape } from '../../app/test/help/app.ts';

// Set BIB_FORCE_SAME=1 when running this suite to check that a broken engine fails it.
export const engine: ProofEngine = process.env.BIB_FORCE_SAME === '1' ? {
  ...rust,
  verdict: pins => ({ result: 'SAME', reason: 'same', control: 'caught', scope: pins.scope, cautions: [], say: 'Forced match.' }),
} : rust;

// Hide the mock's predictable offsets. The caller has to use a token it actually got.
function opaquePages(ask: AskJira): AskJira {
  const issued = new Map<string, string>();
  return async request => {
    const url = new URL(request.path, 'https://jira.invalid');
    const token = url.searchParams.get('nextPageToken');
    if (token !== null) {
      const original = issued.get(token);
      if (!original) return { status: 400, headers: {}, body: '{}' };
      url.searchParams.set('nextPageToken', original);
    }
    const answer = await ask({ ...request, path: url.pathname + url.search });
    const page = JSON.parse(answer.body) as { nextPageToken?: string };
    if (!page.nextPageToken) return answer;
    const next = randomUUID();
    issued.set(next, page.nextPageToken);
    return { ...answer, body: JSON.stringify({ ...page, nextPageToken: next }) };
  };
}

/** Change one spot in memory. The app applies the diff and runs the resulting files in its own box. */
export async function check(id: string, change?: [string, string], items = 101, mode?: 'forbidden' | 'broken-json' | 'short-page') {
  const one = shape(id);
  const tools = bench(engine, { ...one.mock, items });
  if (id === 'S04') tools.ask = opaquePages(tools.ask);
  let executed: string | undefined;
  if (change) {
    const [from, to] = change;
    const places = one.cheap.reduce((n, file) => n + file.text.split(from).length - 1, 0);
    expect(places).toBe(1);
    const files = one.cheap.map(file => ({ ...file, text: file.text.replace(from, () => to) }));
    const diff = diffOf(one.files, files);
    executed = filesSha256(engine.toJs(files));
    expect(executed).not.toBe(filesSha256(engine.toJs(one.cheap)));
    tools.engine = {
      ...engine,
      repair(...args) {
        const original = engine.repair(...args);
        if (original.kind !== 'patched') throw new Error(original.message);
        expect(original.files).toEqual(one.cheap);
        return { ...original, files, diff, patchSha256: sha256(diff) };
      },
    };
  }
  let before: string | undefined;
  let after: string | undefined;
  const done = await prove(tools, {
    files: one.files, args: one.args,
    async before(step, proofId) {
      if (mode) tools.jira.set(step === 'new' || step === 'new2' ? mode : 'normal');
      if (step === 'finish') {
        // The app discards these texts as soon as it saves the result.
        const reads = await tools.store.openReads(proofId);
        before = reads.old?.run.answerText;
        after = reads.new?.run.answerText;
        if (executed) expect(reads.new?.run.executedSha256).toBe(executed);
      }
    },
  });
  expect(done.steps.old?.run.state).toBe('ok');
  expect(done.steps.new?.run.requests).toBeGreaterThan(0);
  return { tools, before, after, ...done };
}

export function sprintKeys(text?: string): string[] {
  const value = JSON.parse(text ?? 'null') as Tagged;
  if (value?.[0] !== 'a') throw new Error('Expected a list of sprint keys.');
  return value[1].map(key => {
    if (key[0] !== 's') throw new Error('Expected a sprint key.');
    return key[1];
  });
}
