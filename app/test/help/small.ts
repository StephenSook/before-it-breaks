import type { Made, Options, Walked } from './app.ts';
import { bench, engineFor, madeFrom, prove, shape } from './app.ts';
import type { Pretend } from './jira.ts';

// One small app that a test can write in a line: the old code, the repaired code, and the copy with only the address changed.

export const OLD = 'route`/rest/agile/1.0/board/${boardId}/backlog?fields=summary`';
export const NEW = 'route`/rest/software/1.0/board/${boardId}/backlog?fields=summary`';
export const COUNT = 'route`/rest/software/1.0/board/${boardId}/backlog/approximate-count`';
export const KEYS = 'page.issues.map((issue) => issue.key)';

const code = (body: string, before: string): string =>
  `import api, { route } from '@forge/api';\n${before}\nexport async function run(boardId) {\n  const ask = async (path, options) => (await api.asUser().requestJira(path, options)).json();\n  ${body}\n}\n`;

export type Change = Partial<Made> & { before?: string };

export function app(old: string, fresh: string, { before = '', ...more }: Change = {}): Made {
  const files = (body: string) => [{ path: 'src/a.js', text: code(body, before) }];
  const { facts } = madeFrom(shape('S02'));
  return {
    files: files(old),
    swap: files(old.replaceAll('/rest/agile/', '/rest/software/')),
    repairs: { cheap: files(fresh) },
    facts: { ...facts, file: 'src/a.js', reads: { ...facts.reads, fieldPaths: ['key'] } },
    entry: { file: 'src/a.js', fn: 'run', exported: true, params: [{ name: 'boardId', kind: 'board' }] },
    needs: ['not-empty', 'total-over-one-page'],
    mustCatch: { cheap: ['item', 'count'] },
    holdsTotal: true,
    ...more,
  };
}

export const GOOD_OLD = `const page = await ask(${OLD}); return { total: page.total, keys: ${KEYS} };`;
export const GOOD_NEW = `const page = await ask(${NEW}); const { count } = await ask(${COUNT}); return { total: count, keys: ${KEYS} };`;
export const good = (more: Change = {}): Made => app(GOOD_OLD, GOOD_NEW, more);

/** A whole check of this app on a pretend Jira. */
export async function check(made: Made, jira: Pretend = {}, options: Partial<Options> = {}) {
  const tools = bench(engineFor(made), jira);
  return { tools, ...(await prove(tools, { files: made.files, args: ['1'], ...options })) };
}

export const told = ({ verdict }: Pick<Walked, 'verdict'>): [string, string] => [verdict.result, verdict.reason];
