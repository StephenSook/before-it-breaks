import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadEngine } from '@bib/engine';
import type { Catalogue, ScanReport, SourceFile } from '@bib/contracts';
import { expect, it } from 'vitest';

// Pin the main commit task/untraced last merged. A moving main would compare the change with itself after merge.
// Move this pin only to a main commit already merged into the branch, so main's own finder changes stay out of the diff.
const base = 'ded2eece0ebce414673bba62f3e5477319f015b4';
const suites = ['finder', 'golden_facts', 'golden_repairs', 'clients', 'reading', 'moved', 'report'];

// In the temporary checkout only, route the fixtures' scan imports through this recorder.
// Keep both the original finder and the original assertions intact. A few tests vary the catalogue.
const recorder = String.raw`
fn scan(files: &[bib_scan::SourceFile], cat: &bib_scan::Catalogue) -> bib_scan::ScanReport {
    use std::{fs::OpenOptions, io::Write, sync::OnceLock};
    static CORE: OnceLock<bib_scan::Catalogue> = OnceLock::new();
    let core = CORE.get_or_init(|| serde_json::from_str(
        include_str!("../../../packages/catalogue/data/core.json")).expect("catalogue"));
    let report = bib_scan::scan(files, cat);
    let mut out = OpenOptions::new().create(true).append(true)
        .open(concat!(env!("CARGO_CRATE_NAME"), ".jsonl")).expect("fixture log");
    writeln!(out, "{}", serde_json::json!([files, (cat != core).then_some(cat), report])).expect("write fixture");
    report
}
`;

it('preserves every existing finder field on the main fixtures and adds manual checks', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bib-parity-'));
  try {
    const archive = join(cwd, 'base.tar');
    execFileSync('git', ['archive', '-o', archive, base, 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml',
      'crates', 'tests/golden', 'tests/fixtures/offset-loop.js', 'packages/catalogue/data/core.json']);
    // A relative name, because some tar builds read a drive letter as a remote host.
    execFileSync('tar', ['-xf', 'base.tar'], { cwd });
    const root = join(cwd, 'crates/bib-scan');
    for (const suite of suites) {
      const path = join(root, 'tests', suite + '.rs');
      const source = readFileSync(path, 'utf8');
      expect(source).toMatch(/use bib_scan::\{[^}]*, scan[,}]/);
      writeFileSync(path, source.replace(', scan', '') + recorder);
    }
    // Exercise the drift that prompted this check even if no original fixture covers it.
    writeFileSync(join(root, 'tests/control.rs'), recorder + String.raw`
#[test]
fn control() {
    let cat = serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json")).expect("catalogue");
    scan(&[bib_scan::SourceFile { path: "control.js".into(), text: "
        mystery('/rest/api/3/search');
        requestJira('/rest/api/2/workflow');
        axios.delete('/wiki/rest/api/content/42');
        requestJira('/rest/api/3/search');
        fetch('https://gw.example.com/pages/proxy/rest/api/3/search');
    ".into() }], &cat);
}
`);
    const all = ['control', ...suites];
    execFileSync('cargo', ['test', '--locked', '-p', 'bib-scan', '--target-dir', resolve('target/finder-parity'),
      ...all.flatMap(name => ['--test', name]), '--', '--test-threads=1'], { cwd, encoding: 'utf8' });

    const engine = await loadEngine();
    const core: Catalogue = JSON.parse(readFileSync(join(cwd, 'packages/catalogue/data/core.json'), 'utf8'));
    let count = 0;
    for (const suite of all) {
      const rows = readFileSync(join(root, suite + '.jsonl'), 'utf8').trim().split('\n');
      for (const line of rows) {
        const [files, cat, expected]: [SourceFile[], Catalogue | null, ScanReport] = JSON.parse(line);
        const actual = engine.scan(files, cat ?? core);
        if (suite === 'control') expect(actual.untraced).toContainEqual(expect.objectContaining({ file: 'control.js', line: 2 }));
        // Compare the complete report, including reportOnly, helper callers, entry points, counts and refusal facts.
        delete actual.untraced;
        delete actual.untracedMore;
        expect(actual, suite + ' ' + files[0]?.path).toStrictEqual(expected);
        count++;
      }
    }
    console.log('Compared %d scans with %s', count, base);
    // 1,058 at ded2eec. A run that records almost nothing must fail, not pass empty.
    expect(count).toBeGreaterThan(1000);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 900_000);
