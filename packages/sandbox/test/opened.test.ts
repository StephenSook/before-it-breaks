import { describe, expect, it } from 'vitest';
import { answer, box, fn } from './helpers.ts';

// Many apps have a small function that gives back Jira's answer itself. Its callers read it, so we read it too.
const ASK = "const jira = await api.asUser().requestJira(route`/rest/api/3/myself`);";
const parts = (text: string): string => `{ ok: true, status: 200, statusText: '', headers: {}, json: async () => 1, text: ${text} }`;

describe('a function that gives back the answer itself', () => {
  it('is read to the end, so the whole body is compared', async () => {
    const { run, value } = await box(fn(`${ASK} return jira;`), { say: () => ({ total: 3, issues: ['A'] }) });
    expect(run.state).toBe('ok');
    expect(value).toEqual({ ok: true, status: 200, json: { total: 3, issues: ['A'] } });
  });

  it('is the same for a plain object with the parts of an answer, which is what our repair gives back', async () => {
    const { value } = await box(fn(`${ASK} const body = await jira.text(); return ${parts('async () => body')};`), { say: () => ({ total: 3 }) });
    expect(value).toEqual({ ok: true, status: 200, json: { total: 3 } });
  });

  it('keeps a body that is not JSON as text, and a bad status as it is', async () => {
    const door = async () => answer('<html>no</html>', 410);
    expect((await box(fn(`${ASK} return jira;`), { door })).value).toEqual({ ok: false, status: 410, text: '<html>no</html>' });
  });

  it('never takes a text for the same text inside JSON', async () => {
    const of = async (body: string) => (await box(fn(`${ASK} return jira;`), { door: async () => ({ ...answer(''), body }) })).value;
    expect([await of('"hello"'), await of('hello')]).toEqual([{ ok: true, status: 200, json: 'hello' }, { ok: true, status: 200, text: 'hello' }]);
  });

  it('reads what Jira sent, also when the code has changed how an answer is read', async () => {
    const changed = 'Object.getPrototypeOf(jira).text = async () => \'{"total":99}\';';
    expect((await box(fn(`${ASK} ${changed} return jira;`), { say: () => ({ total: 3 }) })).value).toEqual({ ok: true, status: 200, json: { total: 3 } });
  });

  it.each([
    ['an answer that was read already', `${ASK} await jira.json(); return jira;`],
    ['an answer inside something else', `${ASK} return { jira };`],
    ['an object with one part more', `return { ...${parts("async () => ''")}, more: 1 };`],
    ['an object with its parts in another order', `const { text, ...rest } = ${parts("async () => ''")}; return { text, ...rest };`],
    ['an object of a class', `class Own { constructor() { Object.assign(this, ${parts("async () => ''")}); } } return new Own();`],
  ])('leaves %s alone, and then it can not be compared', async (_name, body) => {
    const { run } = await box(fn(body));
    expect(run.state).toBe('ok');
    expect(run.tagged).toContain('["x",');
  });

  it('tells it when the reading itself fails', async () => {
    const { run } = await box(fn(`return ${parts("async () => { throw new Error('gone'); }")};`));
    expect(run).toMatchObject({ state: 'threw', errorMessage: 'gone' });
  });
});
