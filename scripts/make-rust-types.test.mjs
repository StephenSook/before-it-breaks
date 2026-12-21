import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const contract = readFileSync(join(root, 'packages/contracts/src/index.ts'), 'utf8');
const script = join(root, 'scripts/make-rust-types.mjs');
const checkedIn = join(root, 'crates/bib-core/src/types.rs');

test('each data declaration appears once, including unions and projections', () => {
  execFileSync(process.execPath, [script, '--check'], { cwd: root });
  const rust = readFileSync(checkedIn, 'utf8');
  const file = ts.createSourceFile('index.ts', contract, ts.ScriptTarget.Latest);
  const names = [...rust.matchAll(/pub (?:struct|enum|type) (\w+)/g)].map(m => m[1]);
  for (const item of file.statements) {
    if (!ts.isTypeAliasDeclaration(item) && !ts.isInterfaceDeclaration(item)) continue;
    const name = item.name.text;
    const count = ['PageCalls', 'Tagged'].includes(name) ? 0 : 1;
    expect(names.filter(n => n === name), name).toHaveLength(count);
  }
});

test('keeps Rust types when the contract is missing or has no data types', () => {
  const scratch = mkdtempSync(join(root, 'crates/bib-core/.types-'));
  try {
    mkdirSync(join(scratch, 'packages/contracts/src'), { recursive: true });
    mkdirSync(join(scratch, 'crates/bib-core/src'), { recursive: true });
    const input = join(scratch, 'packages/contracts/src/index.ts');
    const output = join(scratch, 'crates/bib-core/src/types.rs');
    writeFileSync(output, 'previous types');
    for (const text of [undefined, '', '  ', 'export interface PageCalls {}']) {
      if (text !== undefined) writeFileSync(input, text);
      const result = spawnSync(process.execPath, [script], { cwd: scratch, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(1);
      expect(readFileSync(output, 'utf8')).toBe('previous types');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30_000);

test('generation is stable, follows edits and refuses stale output without fixing it', () => {
  const scratch = mkdtempSync(join(root, 'crates/bib-core/.types-'));
  try {
    mkdirSync(join(scratch, 'packages/contracts/src'), { recursive: true });
    mkdirSync(join(scratch, 'crates/bib-core/src'), { recursive: true });
    const input = join(scratch, 'packages/contracts/src/index.ts');
    const output = join(scratch, 'crates/bib-core/src/types.rs');
    const run = (...args) => spawnSync(process.execPath, [script, ...args], {
      cwd: scratch, encoding: 'utf8',
    });
    writeFileSync(input, contract);
    expect(run('--check').status).toBe(1);
    const generate = () => {
      const result = run();
      expect(result.status, result.stderr).toBe(0);
      return readFileSync(output, 'utf8');
    };
    const first = generate();
    expect(first).toBe(readFileSync(checkedIn, 'utf8'));
    expect(generate()).toBe(first);
    expect(run('--check').status).toBe(0);
    writeFileSync(output, first + '\n');
    expect(run('--check').status).toBe(1);
    expect(readFileSync(output, 'utf8')).toBe(first + '\n');
    writeFileSync(input, contract.replace('interface Pins {', 'interface Pins { extraValue?: boolean;'));
    expect(generate()).toContain('pub extra_value: Option<bool>');
    writeFileSync(input, contract + '\nexport type Unhandled = bigint;');
    expect(run().status).toBe(1);
    expect(readFileSync(output, 'utf8')).toContain('pub extra_value: Option<bool>');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30000);
