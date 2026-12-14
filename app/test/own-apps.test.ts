import { describe, expect, it, vi } from 'vitest';
import type { SourceFile } from '@bib/contracts';
import { bench, prove, rust } from './help/app.ts';
import { told } from './help/small.ts';

// Apps the way people write them, with the real engine and the real box, from the scan to the verdict. Each file has
// other calls too, and some of those have an address that is made while the code runs.

vi.setConfig({ testTimeout: 120_000 });

const manifest = { path: 'manifest.yml', text: 'modules:\n  jira:globalPage:\n    - key: a\n      title: A\npermissions:\n  scopes:\n    - read:jira-work\n    - read:board-scope:jira-software\n    - read:issue-details:jira\n' };
const others = `
export async function anything(path) {
  return requestJira(path);
}
export async function oneItem(key) {
  return requestJira(\`/rest/api/3/issue/\${key}\`);
}`;
const app = (body: string): SourceFile[] => [manifest, { path: 'src/client.js', text: `import { requestJira } from '@forge/bridge';\n${others}\n${body}\n` }];
const whole = async (files: SourceFile[], level: 'cheap' | 'fallback' = 'cheap') => {
  const report = rust.scan(files);
  expect(report.unreadable.length).toBeGreaterThan(0);
  const call = report.calls.find(({ call: { path } }) => path.includes('/backlog'))!;
  const repair = rust.repair(files, call.id, level);
  return { recipe: repair.kind === 'patched' ? repair.recipe : repair.message, done: await prove(bench(rust), { files, args: ['1'], level }) };
};

describe('an app of a stranger', () => {
  it.each([
    ['gives back the answer of Jira as it came', "export async function waiting(boardId) {\n  return requestJira(`/rest/agile/1.0/board/${boardId}/backlog`);\n}"],
    ['gives back the whole body', "export async function waiting(boardId) {\n  const answer = await requestJira(`/rest/agile/1.0/board/${boardId}/backlog`);\n  return answer.json();\n}"],
    ['passes the body to a helper of its own', "const tidy = (page) => ({ ...page, at: 'board' });\nexport async function waiting(boardId) {\n  const answer = await requestJira(`/rest/agile/1.0/board/${boardId}/backlog`);\n  return tidy(await answer.json());\n}"],
  ])('%s', async (_name, body) => {
    const { recipe, done } = await whole(app(body));
    expect([recipe, ...told(done)]).toEqual(['A11', 'SAME', 'same']);
    expect(done.verdict.control).toBe('caught');
  });
});
