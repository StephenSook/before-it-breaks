import { offline } from './offline.ts';
import { checker } from './verify.ts';

// The receipt checker, for every page that checks a receipt. Only these two fixed resources are fetched. A page
// reads its receipt after both arrive.
export async function load() {
  await offline;
  const options = { credentials: 'omit', redirect: 'error', mode: 'same-origin' } as const;
  const [wasm, list] = await Promise.all([fetch('/check.wasm', options), fetch('/keys.json', { ...options, cache: 'no-store' })]);
  if (!wasm.ok || !list.ok) throw Error();
  const keys = await list.json();
  const { instance } = await WebAssembly.instantiate(await wasm.arrayBuffer());
  return { check: checker(instance, keys), hasKeys: Object.keys(keys).length > 0 };
}
