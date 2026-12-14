// Fact 11: how fast does a sealed box start? One QuickJS machine in a worker thread, as the product will run it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const loadedAt = performance.now(); const instance = Math.random().toString(36).slice(2, 8); let runs = 0; let wasm;
const asset = (name) => join(process.cwd(), 'assets', name);

export async function runBoxOnce() {
  const t0 = performance.now(); const cold = runs++ === 0;
  if (!wasm) wasm = new WebAssembly.Module(readFileSync(asset('quickjs.wasm')));
  const compiled = performance.now();
  const worker = new Worker(asset('box-worker.cjs'), { workerData: { wasm }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128 } });
  let online; worker.once('online', () => { online = performance.now(); });
  const said = await new Promise((done, fail) => { worker.once('message', done); worker.once('error', fail); });
  const end = performance.now(); await worker.terminate();
  const ms = (a, b) => Math.round(b - a);
  return { instance, cold, run: runs, sinceLoadMs: ms(loadedAt, t0), compileMs: ms(t0, compiled), threadMs: ms(compiled, online), boxReadyMs: Math.round(said.readyMs), startMs: ms(t0, end) - Math.round(said.loopMs), loopMs: Math.round(said.loopMs), loopRight: said.sum === 1999999000000, allMs: ms(t0, end),
    rssMB: Math.round(process.memoryUsage().rss / 1048576), setMemoryMB: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? null, node: process.version, arch: process.arch, at: new Date().toISOString() };
}
