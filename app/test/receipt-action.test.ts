import { readFileSync } from 'node:fs';
import { CHECKER_URL } from '@bib/contracts';
import { describe, expect, it } from 'vitest';
import { samples } from '../../web/tests/samples.ts';
import { makeReceiptCheck } from '../src/deliver/receipt-card.ts';
import { Refusal } from '../src/mcp/facts.ts';
import { itemReceipt } from '../src/mcp/receipt.ts';

const wasm = readFileSync(new URL('../assets/bib.wasm', import.meta.url));
const { cases, keys, signed } = samples();
const check = () => makeReceiptCheck(wasm, keys);
const receipt = (name: string) => cases.find(([label]) => label === name)![1];
const item = '/rest/api/3/issue/DESIGN-9?fields=issuetype';
const linkPath = '/rest/api/3/issue/DESIGN-9/remotelink?globalId=before-it-breaks%3Areceipt';
const none = 'This work item has no signed Before It Breaks receipt. Open Before It Breaks on it and run the check.';
const link = (signed: string) => ({
  globalId: 'before-it-breaks:receipt', relationship: 'Before It Breaks receipt',
  object: { title: 'DIFFERENT ANSWER - private title', url: CHECKER_URL + signed },
});

/** Answers Jira's reads in order and records each one. */
function jira(...answers: { status: number; body?: string }[]) {
  const calls: string[] = [];
  const ask = async ({ method, path }: { method: string; path: string }) => {
    calls.push(method + ' ' + path);
    const next = answers.shift();
    if (!next) throw Error('Unexpected read: ' + path);
    return { status: next.status, headers: {}, body: next.body ?? '' };
  };
  return { ask, calls };
}

describe('the work item receipt action', () => {
  it('reads the item, then its receipt link, as the person and says the signed result', async () => {
    const { ask, calls } = jira({ status: 200, body: '{"key":"DESIGN-9"}' }, { status: 200, body: JSON.stringify(link(receipt('good'))) });
    const answer = await itemReceipt(ask, ' design-9 ', check);
    expect(calls).toEqual(['GET ' + item, 'GET ' + linkPath]);
    expect(answer).toMatchObject({ known: true, complete: true, key: 'DESIGN-9' });
    expect(answer.say).toMatch(/^Work item DESIGN-9\nSAME ANSWER\nApp today 4,641\. Repaired 4,641\. Counted one by one 4,641\.\n/);
    expect(answer.say).toContain('Open this work item. Run a fresh live check of the same repair on your code. If it passes, check the commit you shipped before closing.');
    expect(answer.say).toContain(CHECKER_URL + receipt('good'));
    expect(answer.say).not.toMatch(/private|DIFFERENT/);
  });

  it.each([
    ['one call', receipt('call'), 'Run a live check on your actual code.'],
    ['user access', signed({ cautions: ['asked-as-you-not-as-the-app'] }), "Test the repair with the app's own access."],
    ['both limits', receipt('cautions'), 'Run a live check on your actual code.'],
  ])('keeps the item open after SAME with %s', async (_, value, step) => {
    const { ask } = jira({ status: 200 }, { status: 200, body: JSON.stringify(link(value)) });
    const { say } = await itemReceipt(ask, 'DESIGN-9', check);
    expect(say.split('\n')[1]).toBe('SAME ANSWER');
    expect(say).not.toMatch(/\bDone\b|before closing|apply the patch/i);
    expect(say).toContain(step);
  });

  it.each([['different', 'DIFFERENT ANSWER'], ['partial', 'NOT PROVEN']])('says check the fix again for %s', async (name, word) => {
    const { ask } = jira({ status: 200 }, { status: 200, body: JSON.stringify([link(receipt(name))]) });
    const { say } = await itemReceipt(ask, 'DESIGN-9', check);
    expect(say.split('\n')[1]).toBe(word);
    expect(say).toContain('Open Before It Breaks on this work item and check the fix again.');
  });

  it.each(['edited', 'other', 'conflict'])('treats a %s receipt as no receipt', async (name) => {
    const { ask } = jira({ status: 200 }, { status: 200, body: JSON.stringify(link(receipt(name))) });
    expect((await itemReceipt(ask, 'DESIGN-9', check)).say).toBe('Work item DESIGN-9\n' + none);
  });

  it('says no receipt only when the item exists and has none', async () => {
    const { ask, calls } = jira({ status: 200 }, { status: 404 }, { status: 200 });
    expect(await itemReceipt(ask, 'DESIGN-9', check)).toEqual({ known: true, complete: true, key: 'DESIGN-9', say: 'Work item DESIGN-9\n' + none });
    expect(calls).toEqual(['GET ' + item, 'GET ' + linkPath, 'GET ' + item]);
  });

  it('does not call an item that disappears between reads a missing receipt', async () => {
    const gone = jira({ status: 200 }, { status: 404 }, { status: 404 });
    expect(await itemReceipt(gone.ask, 'DESIGN-9', check)).toEqual({ known: false, complete: true, say: 'I could not find work item DESIGN-9, or you cannot open it.' });
    const lost = jira({ status: 200 }, { status: 404 }, { status: 503 });
    expect(await itemReceipt(lost.ask, 'DESIGN-9', check)).toEqual({ known: false, complete: false, say: 'Could not read work item DESIGN-9. Try again.' });
  });

  it('never calls a missing or hidden item a missing receipt', async () => {
    const { ask, calls } = jira({ status: 404 });
    const answer = await itemReceipt(ask, 'DESIGN-9', check);
    expect(calls).toEqual(['GET ' + item]);
    expect(answer).toEqual({ known: false, complete: true, say: 'I could not find work item DESIGN-9, or you cannot open it.' });
  });

  it.each([
    [[{ status: 500 }], 'Could not read work item DESIGN-9. Try again.'],
    [[{ status: 200 }, { status: 429 }], 'Could not read the receipt on DESIGN-9. Try again.'],
    [[{ status: 200 }, { status: 200, body: 'not json' }], 'Could not read the receipt on DESIGN-9. Try again.'],
  ])('reports a failed read as unfinished, never as a result', async (answers, say) => {
    const { ask } = jira(...answers);
    expect(await itemReceipt(ask, 'DESIGN-9', check)).toEqual({ known: false, complete: false, say });
  });

  it.each(['', 'DESIGN', 'DESIGN-0', 'DESIGN-9 and OTHER-1', '../myself', 'DESIGN-9?x=1'])('refuses %j before reading Jira', async (text) => {
    const { ask, calls } = jira();
    await expect(itemReceipt(ask, text, check)).rejects.toBeInstanceOf(Refusal);
    expect(calls).toEqual([]);
  });
});
