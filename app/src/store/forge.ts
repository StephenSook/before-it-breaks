import { kvs, WhereConditions } from '@forge/kvs';
import type { Kv } from './kv.ts';

/** Forge's own storage. Every value gets an end time, so nothing of a person stays for ever. */
export const forgeKv: Kv = {
  get: (key) => kvs.get(key),
  async list(prefix, limit) {
    const page = await kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(limit).getMany();
    return page.results.map(row => row.key);
  },
  async set(key, value, { ttlMs, once = false }) {
    const ttl = { value: Math.ceil(ttlMs / 1000), unit: 'SECONDS' as const };
    if (!once) {
      await kvs.set(key, value, { ttl });
      return true;
    }
    try {
      await kvs.set(key, value, { ttl, keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch (error) {
      // Somebody was first when the key is there now. Anything else is a real failure.
      if ((await kvs.get(key)) !== undefined) return false;
      throw error;
    }
  },
  delete: (key) => kvs.delete(key),
};
