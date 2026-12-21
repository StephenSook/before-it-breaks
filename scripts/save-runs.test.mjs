import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('saves a run only after the log contains every requested step', () => {
  const folder = mkdtempSync(join(tmpdir(), 'save-runs-'));
  try {
    const path = join(folder, 'record.json');
    const script = fileURLToPath(new URL('./save-runs.mjs', import.meta.url));
    const save = (input, ...args) => spawnSync(process.execPath, [script, 'abcdef0', 'one', ...args], { input, encoding: 'utf8' });
    const lines = ['start', 'walk', 'finish'].map((step, n) =>
      `INFO 2026-01-01T00:00:0${n}Z id ${JSON.stringify({ step, proof: 'one' })}`);
    writeFileSync(path, 'previous record');
    for (const input of ['', lines[0]]) {
      expect(save(input, '--out', path).status).toBe(1);
      expect(readFileSync(path, 'utf8')).toBe('previous record');
    }
    const log = lines.join('\n');
    const printed = save(log);
    expect(printed.status).toBe(0);
    expect(JSON.parse(printed.stdout).proofs[0].proof).toBe('one');
    expect(save(log, '--out', path).status).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe(printed.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
