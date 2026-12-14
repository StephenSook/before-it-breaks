// A throwaway page that measures live facts. It only reads. See ../../../../docs/live-facts.md
import Resolver from '@forge/resolver';
import { BOARDS, FACTS } from './facts.js';

const resolver = new Resolver();
// One log line holds about 4,000 characters, so long answers go out in numbered parts.
const write = (name, value) => { const text = JSON.stringify(value); const size = 4000; const n = Math.ceil(text.length / size); for (let i = 0; i < n; i++) console.log(`[LF] ${name} ${i + 1}/${n} ${text.slice(i * size, (i + 1) * size)}`); };

resolver.define('boards', () => BOARDS);
resolver.define('fact', async ({ payload }) => {
  const name = String(payload.name);
  const tag = `${name}${payload.tag ?? ''}`;
  try {
    if (!Object.hasOwn(FACTS, name)) throw new Error('no such fact');
    const value = await FACTS[name](payload.options ?? {});
    write(tag, value);
    return value;
  } catch (e) { const bad = { error: String(e?.stack ?? e).slice(0, 1500) }; write(tag, bad); return bad; }
});
resolver.define('note', ({ payload }) => { write('page', payload); return true; });
export const handler = resolver.getDefinitions();
