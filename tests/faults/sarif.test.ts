import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { beforeAll, expect, it } from 'vitest';

// The file that `bib scan <folder> --sarif <file>` writes, held against the official schema of the format.

interface Ajv {
  compile(schema: object): ((data: unknown) => boolean) & { errors?: unknown[] | null };
}
// ESLint brings this checker of schemas along. We ask for ESLint's copy, so that no package is added for one test.
const need = createRequire(createRequire(import.meta.url).resolve('eslint/package.json'));
const AjvClass = need('ajv') as new (options: object) => Ajv;

const schemaText = readFileSync(resolve('tests/fixtures/sarif/sarif-schema-2.1.0.json'));
const valid = new AjvClass({ allErrors: true, unknownFormats: 'ignore' }).compile(JSON.parse(schemaText.toString()) as object);
const exe = resolve(`target/debug/bib${process.platform === 'win32' ? '.exe' : ''}`);

beforeAll(() => {
  execFileSync('cargo', ['build', '--quiet', '--locked', '-p', 'bib-cli'], { stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: resolve('target') } });
}, 900_000);

interface Sarif {
  version: string;
  runs: { results: { ruleId?: string; level: string }[]; tool: { driver: { rules: { id: string; helpUri?: string }[] } }; invocations: { toolExecutionNotifications: { level: string }[] }[] }[];
}

it('the schema is the one that OASIS published, byte for byte', () => {
  expect(createHash('sha256').update(schemaText).digest('hex')).toBe('ad6db49878699b091f3eeb765b6e29e92a34bad4da88664d000c923b549c3a25');
});

it('a file with calls, a file that we could not read and an address that we can not know fit the schema', () => {
  mkdirSync('.gate', { recursive: true });
  const cwd = mkdtempSync(resolve('.gate/sarif-'));
  try {
    mkdirSync(join(cwd, 'src'));
    const put = (name: string, text: string) => writeFileSync(join(cwd, 'src', name), text);
    put('one #1.js', "requestJira('/rest/agile/1.0/board/1/backlog');\nrequestJira('/rest/api/3/workflow');\n");
    put('two.js', 'export const ask = (where) => requestJira(where);\nask(location.hash);\n');
    put('manual.ts', "mystery('/rest/api/3/workflow');");
    put('broken.js', 'function (');
    const { status } = spawnSync(exe, ['scan', '.', '--sarif', 'out.sarif'], { cwd });
    expect(status).toBe(2);
    const file = JSON.parse(readFileSync(join(cwd, 'out.sarif'), 'utf8')) as Sarif;
    expect(valid(file), JSON.stringify(valid.errors)).toBe(true);
    const [run] = file.runs;
    expect(run!.results.length).toBeGreaterThanOrEqual(2);
    expect(run!.results).toContainEqual(expect.objectContaining({ ruleId: 'untraced', level: 'note' }));
    const rule = run!.tool.driver.rules.find(r => r.id === 'untraced');
    expect(rule?.helpUri).toContain('docs/use-in-ci.md#untraced-addresses');
    expect(run!.tool.driver.rules.filter(r => r.id !== 'untraced').every(({ helpUri }) => helpUri?.startsWith('https://developer.atlassian.com/'))).toBe(true);
    expect(run!.invocations[0]!.toolExecutionNotifications.map(({ level }) => level)).toEqual(['error', 'note']);

    // The schema says no to a file with a fault, so a yes means something.
    for (const spoil of [(bad: Sarif) => (bad.version = '2.0.0'), (bad: Sarif) => (bad.runs[0]!.results[0]!.level = 'bad'), (bad: Sarif) => delete (bad.runs[0] as Partial<Sarif['runs'][0]>).tool]) {
      const bad = structuredClone(file);
      spoil(bad);
      expect(valid(bad)).toBe(false);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
