import { expect, it } from 'vitest';
import { app, check, GOOD_NEW, GOOD_OLD, NEW, OLD } from './help/small.ts';

it.each([50, 100, 5000])('keeps the same answer when a loop reads by %i', async (size) => {
  const route = '/rest/software/1.0/board/${boardId}/backlog?fields=status&maxResults=' + size;
  const pages = `const page = await ask(${NEW});
    let total = 0, token;
    do {
      const more = await ask(token ? route\`${route}&nextPageToken=\${token}\` : route\`${route}\`);
      total += more.issues.length;
      token = more.isLast ? undefined : more.nextPageToken;
    } while (token);
    return { total, keys: page.issues.map(issue => issue.key) };`;
  const done = await check(app(GOOD_OLD, pages, { mustCatch: { cheap: ['item'] } }), { items: 231 });
  expect(done.verdict.result).toBe('SAME');
  expect(done.steps.new?.run.requests).toBe(1 + Math.ceil(231 / size));
}, 60_000);

it('keeps the same answer for three calls together', async () => {
  const three = (path: string, body: string) => body.replace('const page = await ask(' + path + ');',
    `const [page] = await Promise.all([ask(${path}), ask(${path}), ask(${path})]);`);
  const done = await check(app(three(OLD, GOOD_OLD), three(NEW, GOOD_NEW)), { items: 231 });
  expect(done.verdict.result).toBe('SAME');
  expect(done.steps.old?.run.requests).toBe(3);
}, 60_000);
