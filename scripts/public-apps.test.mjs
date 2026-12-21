import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { loadEngine } from '@bib/engine';
import { movedCounts } from './lib/moved-counts.mjs';

it('rejects missing and empty repository lists before building or writing counts', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'public-apps-'));
  try {
    const script = fileURLToPath(new URL('./public-apps.mjs', import.meta.url));
    const output = join(cwd, 'docs/numbers/public-apps.json');
    mkdirSync(join(cwd, 'docs/numbers'), { recursive: true });
    mkdirSync(join(cwd, 'scripts'));
    writeFileSync(join(cwd, 'scripts/build-app.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync('built', 'yes');");
    writeFileSync(output, 'previous counts');
    for (const input of [undefined, '', 'null', '{"repos":[]}', '{"repos":[" "]}']) {
      if (input !== undefined) writeFileSync(join(cwd, 'list.json'), input);
      const result = spawnSync(process.execPath, ['--experimental-transform-types', script, '--list', 'list.json'], {
        cwd, env: { ...process.env, GITHUB_TOKEN: '' }, encoding: 'utf8',
      });
      expect(result.status, result.stderr).toBe(1);
      expect(existsSync(join(cwd, 'built'))).toBe(false);
      expect(result.stderr).toMatch(/ENOENT|SyntaxError|repository list|no repositories/);
      expect(readFileSync(output, 'utf8')).toBe('previous counts');
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);

it('counts each app once and keeps missing totals out of the retirement figures', async () => {
  const engine = await loadEngine();
  const body = (name, answer) => `export async function ${name}() {
    const response = await requestJira('/rest/api/3/search/jql?jql=project%3DTEST');
    const page = await response.json();
    return ${answer};
  }`;
  const scan = text => engine.scan([{ path: 'app.js', text: "import { requestJira } from '@forge/bridge';\n" + text }]);
  const counts = { appsUsingNewCall: 0, appsWithMissingTotal: 0, missingTotalPlaces: 0 };
  const mixed = scan(body('list', 'page.total || 0') + body('size', '{ count: page.issues.length }') +
    "export function old() { return requestJira('/rest/api/3/search'); }");
  const { moved, retiring } = movedCounts(counts, mixed);
  expect(moved).toHaveLength(2);
  expect(retiring).toHaveLength(1);
  movedCounts(counts, scan(body('list', 'page.issues')));
  movedCounts(counts, scan("export function other() { return requestJira('/rest/api/3/issue/1'); }"));
  expect(counts).toEqual({ appsUsingNewCall: 2, appsWithMissingTotal: 1, missingTotalPlaces: 2 });
});
