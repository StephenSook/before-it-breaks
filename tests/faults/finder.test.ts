import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { catalogue } from '@bib/catalogue';

const script = resolve('scripts/check-ourselves.mjs');
const backlog = "requestJira('/rest/agile/1.0/board/1/backlog');";
const workflow = "requestJira('/rest/api/3/workflow');";
const date = (path: string) => catalogue.entries.find(e => e.path === path)?.planFor;

it('reports intended calls, then fails on two new calls outside the list and still writes SARIF', () => {
  mkdirSync('.gate', { recursive: true });
  const cwd = mkdtempSync(resolve('.gate/finder-'));
  function put(path: string, text: string) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  try {
    execFileSync('git', ['init', '--quiet'], { cwd });
    put('sample/src/one.js', backlog);
    put('scripts/live-facts/app/src/two.js', workflow);
    put('app/test/three.ts', backlog);
    put('app/src/four.test.ts', workflow);
    put('app/src/ok.ts', "requestJira('/rest/software/1.0/board/1/backlog');");
    const clean = run();
    expect(clean.status, clean.stderr).toBe(0);
    for (const path of ['sample/src/one.js', 'scripts/live-facts/app/src/two.js']) expect(clean.stdout).toContain(path + ':1');
    // A call in a test never runs for a customer, so it is not named.
    for (const path of ['app/test/three.ts', 'app/src/four.test.ts', 'ok.ts']) expect(clean.stdout).not.toContain(path + ':');

    put('app/src/ok.ts', "mystery('/rest/api/3/search');");
    const untraced = run('--sarif', 'out.sarif');
    expect(untraced.status).toBe(1);
    expect(untraced.stdout.trim().split('\n').at(-1)).toContain('Untraced addresses: 1.');
    expect(untraced.stdout).toContain('app/src/ok.ts:1');
    const notes = JSON.parse(readFileSync(join(cwd, 'out.sarif'), 'utf8')).runs[0].results;
    expect(notes).toContainEqual(expect.objectContaining({
      level: 'note', message: { text: expect.stringContaining('by hand') },
    }));
    put('app/src/ok.ts', "requestJira('/rest/software/1.0/board/1/backlog');");

    // An untracked file, a near miss for the test directory, and a call without a recipe.
    put('app/test-helper/new #1.ts', ['// first line', backlog, workflow].join('\n'));
    const broken = run('--sarif', 'out.sarif');
    expect(broken.status).toBe(1);
    const boardDate = date('/rest/agile/1.0/board/{boardId}/backlog');
    const workflowDate = date('/rest/api/3/workflow');
    expect(boardDate).toBeTruthy();
    expect(workflowDate).toBeTruthy();
    expect(broken.stdout).toContain('app/test-helper/new #1.ts:2');
    expect(broken.stdout).toContain('app/test-helper/new #1.ts:3');
    // Required fields of SARIF 2.1.0 plus the locations needed to show a warning on the line.
    const log = JSON.parse(readFileSync(join(cwd, 'out.sarif'), 'utf8'));
    expect(log.version).toBe('2.1.0');
    expect(log.runs).toHaveLength(1);
    const [{ tool, results }] = log.runs;
    expect(tool.driver.name).toBeTruthy();
    expect(results).toHaveLength(4);
    const warnings = results.filter((r: { level: string }) => r.level === 'warning');
    expect(warnings).toHaveLength(2);
    for (const [index, result] of warnings.entries()) {
      expect(tool.driver.rules).toContainEqual(expect.objectContaining({ id: result.ruleId }));
      expect(result.message.text).toContain(index === 0 ? boardDate : workflowDate);
      expect(result.locations[0].physicalLocation).toMatchObject({
        artifactLocation: { uri: 'app/test-helper/new%20%231.ts' }, region: { startLine: index + 2 },
      });
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 90_000);
