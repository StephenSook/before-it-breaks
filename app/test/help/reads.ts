import type { Kv } from '../../src/store/kv.ts';

/** The names that are read while `run` works. */
export async function readBy<T>(kv: Kv, run: () => Promise<T>): Promise<{ names: string[]; value: T }> {
  const names: string[] = [];
  const get = kv.get.bind(kv);
  kv.get = (key) => {
    names.push(key);
    return get(key);
  };
  try {
    return { value: await run(), names };
  } finally {
    kv.get = get;
  }
}
