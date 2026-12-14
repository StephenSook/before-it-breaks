import { parentPort, workerData } from 'node:worker_threads';
import { QuickJS } from 'quickjs-wasi';

async function main() {
  const t = performance.now();
  const vm = await QuickJS.create({ wasm: workerData.wasm, memoryLimit: 96 * 1024 * 1024 });
  vm.evalCode('1 + 1').dispose();
  const ready = performance.now();
  const sum = vm.evalCode('let n = 0; for (let i = 0; i < 2000000; i++) n += i; n');
  parentPort.postMessage({ readyMs: ready - t, loopMs: performance.now() - ready, sum: sum.toNumber() });
}
main();
