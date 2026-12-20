// The one small part of Forge storage that we use, and a twin in memory with the same limits for tests.

export interface Kv {
  /** The value, or undefined. Forge can still give a value for a while after its time is up, so the caller checks the time. */
  get(key: string): Promise<unknown>;
  /** One bounded page of names. The caller still checks each value and its end time. */
  list(prefix: string, limit: number): Promise<string[]>;
  /** With `once`, a key that is there already stays as it is and the answer is false. */
  set(key: string, value: unknown, options: { ttlMs: number; once?: boolean }): Promise<boolean>;
  delete(key: string): Promise<void>;
}

/** What Forge storage takes: https://developer.atlassian.com/platform/forge/limits-kvs-ce/ */
export const MAX_VALUE_BYTES = 240 * 1024;
export const MAX_KEY = 500;
const KEY = /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/;

/**
 * What storage does with a value after its end. Forge says that it deletes it within 48 hours, and that a read may still
 * give it until then. It does not say what "only when it is not there" answers in that time. So we are ready for all three:
 * the value is `kept`, it is `hidden` from a read and still in the way, or it is `gone`.
 * https://developer.atlassian.com/platform/forge/storage-reference/kvs-api/
 */
export type AfterEnd = 'kept' | 'hidden' | 'gone';

export function memoryKv(clock: () => number = () => 0, after: AfterEnd = 'kept'): Kv & { readonly keys: () => string[]; readonly dump: () => string } {
  const values = new Map<string, string>();
  const ends = new Map<string, number>();
  const ended = (key: string): boolean => (ends.get(key) ?? Infinity) <= clock();
  const checked = (key: string): string => {
    if (!KEY.test(key) || key.length > MAX_KEY) throw new Error(`Storage does not take this key: ${key}`);
    return key;
  };
  return {
    async get(key) {
      const text = after !== 'kept' && ended(key) ? undefined : values.get(checked(key));
      return text === undefined ? undefined : (JSON.parse(text) as unknown);
    },
    async list(prefix, limit) {
      const keys: string[] = [];
      for (const key of values.keys()) {
        if (keys.length >= limit) break;
        if (key.startsWith(prefix) && (after === 'kept' || !ended(key))) keys.push(key);
      }
      return keys;
    },
    async set(key, value, { ttlMs, once = false }) {
      if (!(ttlMs > 0)) throw new Error('A value needs a time to live.');
      const text = JSON.stringify(value);
      if (Buffer.byteLength(text) > MAX_VALUE_BYTES) throw new Error(`Storage does not take ${Buffer.byteLength(text)} bytes in one value.`);
      if (once && values.has(checked(key)) && !(after === 'gone' && ended(key))) return false;
      values.set(checked(key), text);
      ends.set(key, clock() + ttlMs);
      return true;
    },
    async delete(key) {
      values.delete(checked(key));
    },
    keys: () => [...values.keys()],
    dump: () => JSON.stringify([...values]),
  };
}
