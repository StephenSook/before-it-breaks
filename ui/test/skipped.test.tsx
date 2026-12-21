import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { startScan } from '../../app/src/deliver/page.ts';
import { nextAnswer } from '../../app/src/mcp/next.ts';
import { desk } from '../../app/test/deliver-help.ts';
import { View } from '../src/App.tsx';
import { readFolder } from '../src/files.ts';
import { reach } from './states.ts';

it.each([false, true])('counts skipped code from the folder and the scanner (partial %s)', async partial => {
  const { env, owner, tools } = await desk();
  const folder = await readFolder([
    { path: 'main.js', size: 40, text: async () => "requestJira('/rest/api/3/myself');" },
    { path: 'notes.md', size: 1, text: async () => '' },
    ...(partial ? [
      { path: 'large.ts', size: 250000, text: async () => { throw Error('Do not open'); } },
      { path: 'bad.js', size: 10, text: async () => 'function (' },
    ] : []),
  ]);
  if (!folder.ok) throw Error(folder.problem);
  const { flow, site } = await reach('nothing-found', 'open', { wrap: inner => ({
    ...inner, startScan: input => startScan(env, input),
  }) });
  await flow.scan({ kind: 'files', files: folder.files }, folder.left);
  const html = renderToStaticMarkup(<View state={flow.state} site={site} flow={flow} />);
  const saved = await tools.store.openOwn(owner, 'last-scan');
  const answer = await nextAnswer(env);
  if (partial) {
    expect(html).toContain('2 skipped');
    expect(html).not.toContain('Nothing in this app stops working.');
    expect(flow.state.said.text).toContain('We skipped 2 code files.');
    expect(saved).toMatchObject({ partial: true, skipped: 2 });
    expect(JSON.stringify(saved)).not.toContain('large.ts');
    expect(answer.say).toContain('We skipped 2 code files.');
  } else {
    expect(html).toContain('Nothing in this app stops working.');
    expect(answer.say).toContain('no retiring calls');
  }
});
