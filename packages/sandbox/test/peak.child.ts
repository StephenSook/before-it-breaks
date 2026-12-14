// Run by sizes.test.ts in a process of its own: the largest allowed answers, all at once and all kept by the code.
import { runInBox } from '../src/index.ts';
import { MAX_ANSWER_BYTES, MAX_ANSWERS_BYTES } from '../src/sizes.ts';

const megabytes = () => Math.round((process.resourceUsage().maxRSS * 1024) / 1e6);
const before = megabytes();
const count = MAX_ANSWERS_BYTES / MAX_ANSWER_BYTES;
const text = `import api, { route } from '@forge/api';
export const run = async () => {
  const all = await Promise.all(Array.from({ length: ${count} }, async (_, i) => (await api.asUser().requestJira(route\`/rest/api/3/issue/\${i}\`)).text()));
  return all.reduce((sum, body) => sum + body.length, 0);
};`;
const run = await runInBox({
  files: [{ path: 'a.js', text }],
  entry: { file: 'a.js', fn: 'run', exported: true, params: [] },
  args: [],
  now: 0,
  seed: 1,
  // A new text each time, as a real answer is.
  door: async ({ path }) => ({ status: 200, headers: {}, body: `"${path.padEnd(MAX_ANSWER_BYTES - 2, 'x')}"` }),
});
console.log(JSON.stringify({ state: run.state, tape: run.tape.length, before, peak: megabytes() }));
