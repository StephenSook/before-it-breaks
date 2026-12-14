// Run after building the native debug tool and the release WebAssembly module.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const catalogue = read('packages/catalogue/data/core.json');
const binary = readFileSync('target/wasm32-unknown-unknown/release/bib_wasm.wasm');
const exe = process.platform === 'win32' ? 'target/debug/bib.exe' : 'target/debug/bib';
const start = performance.now();
const mod = new WebAssembly.Module(binary);
const imports = Object.create(null);
for (const item of WebAssembly.Module.imports(mod)) {
  assert.equal(item.kind, 'function');
  assert.ok(['__wbindgen_placeholder__', '__wbindgen_externref_xform__'].includes(item.module));
  const links = imports[item.module] ??= Object.create(null);
  links[item.name] = () => { throw new Error('Unexpected host call ' + item.name); };
}
const wasm = new WebAssembly.Instance(mod, imports).exports;
const loadMs = performance.now() - start;
let comparisons = 0;

function compare(op, args) {
  const input = Buffer.from(JSON.stringify(args));
  const pointer = wasm.bib_alloc(input.length);
  new Uint8Array(wasm.memory.buffer, pointer, input.length).set(input);
  const result = BigInt.asUintN(64, wasm[op](pointer, input.length));
  const ptr = Number(result >> 32n);
  const len = Number(result & 0xffffffffn);
  const output = Buffer.from(new Uint8Array(wasm.memory.buffer, ptr, len));
  wasm.bib_free(ptr, len);
  wasm.bib_free(pointer, input.length);
  const native = execFileSync(exe, [op, '-'], { input });
  assert.equal(native.at(-1), 10);
  assert.deepEqual(output, native.subarray(0, -1), op);
  comparisons++;
  return JSON.parse(output);
}

for (let i = 1; i <= 14; ++i) {
  const id = 'S' + String(i).padStart(2, '0');
  const row = read('tests/golden/shapes/' + id + '.json');
  const { files } = row;
  const scan = compare('scan', { files, catalogue });
  assert.equal(scan.calls.length, 1, id);
  const callId = scan.calls[0].id;
  assert.deepEqual(scan.entries[callId], row.entry);
  assert.deepEqual(compare('swapOnly', { files, callId }), row.swap);
  const js = compare('toJs', { files });
  assert.ok(js.some(f => f.path === row.entry.file && f.text.includes(row.entry.fn)), id);
  for (const level of ['cheap', 'fallback']) {
    const outcome = compare('repair', { files, callId, level, catalogue });
    if (['S01', 'S02', 'S03', 'S09'].includes(id)) {
      assert.equal(outcome.kind, 'patched');
      assert.deepEqual(outcome.files, row[level]);
    } else {
      assert.equal(outcome.kind, 'refused');
    }
  }
}
console.log({ runtime: process.version, bytes: binary.length, loadMs, comparisons });
