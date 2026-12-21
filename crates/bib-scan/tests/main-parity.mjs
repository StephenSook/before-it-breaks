// Run with node crates/bib-scan/tests/main-parity.mjs [main revision].
// Exercise the same fixtures and capture the actual private summaries in two
// isolated builds. No scanner flags or test hooks in the shipped reader.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const target = join(root, 'target');
mkdirSync(target, { recursive: true });
const temp = mkdtempSync(join(target, 'main-parity-'));
const base = process.argv[2] ?? 'origin/main';
const fixtures = ['finder', 'golden_facts', 'golden_repairs'];
const read = file => readFileSync(file, 'utf8');

function capture(name) {
  const dir = join(temp, name);
  const crates = join(dir, 'crates');
  const scan = join(crates, 'bib-scan');
  const output = join(dir, 'observations');
  mkdirSync(output, { recursive: true });
  const archive = execFileSync('git', ['archive', base, 'crates', 'Cargo.toml', 'Cargo.lock',
    'rust-toolchain.toml', 'tests/golden', 'tests/fixtures', 'packages/catalogue/data'], { cwd: root, maxBuffer: 32 * 1024 ** 2 });
  execFileSync('tar', ['-xf', '-'], { cwd: dir, input: archive });
  if (name === 'branch') {
    // Keep main's tests and inputs in place, including the original finder warnings.
    for (const path of ['Cargo.toml', 'Cargo.lock', 'crates/bib-scan/Cargo.toml', 'crates/bib-core/src', 'crates/bib-scan/src']) {
      cpSync(join(root, path), join(dir, path), { recursive: true });
    }
  }
  function insert(path, marker, replacement) {
    const file = join(scan, 'src', path);
    const source = read(file);
    assert.equal(source.split(marker).length, 2, 'Expected one marker in ' + path);
    writeFileSync(file, source.replace(marker, () => replacement));
  }
  for (const type of ['Helper', 'Verb']) {
    insert('calls/helpers.rs', 'enum ' + type + ' {', '#[derive(Debug)]\nenum ' + type + ' {');
  }
  insert('calls/http.rs', 'pub(super) struct Client {', '#[derive(Debug)]\npub(super) struct Client {');
  // Record the summaries the reader actually used, including method and prefix.
  insert('calls/helpers.rs', '\n        values\n    }', `
        let mut summaries = Vec::new();
        for (path, exports) in &self.exports {
            for (name, helper) in exports {
                summaries.push(format!("export {path} {name} {helper:?}"));
            }
        }
        for (symbol, helper) in &values.0 {
            summaries.push(format!("{symbol:?} {helper:?}"));
        }
        for (class, methods) in &values.1 {
            for (method, client) in methods {
                summaries.push(format!("{class} {method} {client:?}"));
            }
        }
        for symbol in &values.2 {
            summaries.push(format!("branched {symbol:?}"));
        }
        summaries.sort();
        crate::observe("helpers", &(files, p.file), &summaries);
        values
    }`);
  insert('lib.rs', '    report.other_uses.dedup();', `
    report.other_uses.dedup();
    // reportOnly is the wire name for calls with no repair yet.
    let mut rows = serde_json::to_value(&report.report_only).unwrap();
    rows.as_array_mut().unwrap().retain(|r| r.get("trace").is_none());
    observe("scan", &(files, catalogue), &serde_json::json!({
        "calls": report.calls, "noRepairYet": rows, "unreadable": report.unreadable,
        "entries": report.entries, "otherUses": report.other_uses,
        "otherAtlassianCalls": report.other_atlassian_calls, "usesMoved": report.uses_moved,
    }));`);
  insert('lib.rs', 'fn hash(text: &str)', `
fn observe(kind: &str, key: &impl serde::Serialize, value: &impl serde::Serialize) {
    let id = hash(&serde_json::to_string(key).unwrap());
    let dir = std::path::PathBuf::from(std::env::var_os("OBSERVATIONS").unwrap());
    std::fs::write(dir.join(format!("{kind}-{id}.json")), serde_json::to_vec(value).unwrap()).unwrap();
}

fn hash(text: &str)`);
  writeFileSync(join(scan, 'tests', 'helper_write.rs'), `
#[test]
fn named_import() {
    let cat = serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json")).unwrap();
    bib_scan::scan(&[bib_scan::SourceFile { path: "page.js".into(), text:
        "import { got as client } from 'got'; function remove(p) { return client.delete(p); } async function page() { await remove('https://x.atlassian.net/rest/api/3/version/7'); return requestJira('/rest/api/3/search?jql=project=X'); }".into() }], &cat);
}`);
  execFileSync('cargo', ['test', '--locked', '-p', 'bib-scan', ...[...fixtures, 'helper_write'].flatMap(test => ['--test', test]),
    '--', '--test-threads=1'], { cwd: dir, stdio: 'inherit', env: { ...process.env, OBSERVATIONS: output, CARGO_TARGET_DIR: join(temp, 'build') } });
  return output;
}

try {
  const before = capture('main');
  const after = capture('branch');
  const keys = readdirSync(before).sort();
  assert.deepEqual(readdirSync(after).sort(), keys);
  for (const key of keys) {
    assert.deepEqual(JSON.parse(read(join(after, key))), JSON.parse(read(join(before, key))), key);
  }
  const helpers = keys.filter(key => key.startsWith('helpers-')).length;
  assert(helpers && keys.length > helpers);
  console.log(`Matched ${keys.length - helpers} scans and ${helpers} helper tables against ${base}.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
