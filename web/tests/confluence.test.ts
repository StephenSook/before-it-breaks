import { Window } from 'happy-dom';
import { expect, it, vi } from 'vitest';
import type { Finding } from '../scan.ts';

vi.mock('../proof.ts', () => ({}));
vi.mock('../offline.ts', () => ({ offline: Promise.resolve() }));

it('offers the Confluence patch with its notice and no link to a Jira proof', async () => {
  const browser = new Window();
  const doc = browser.document;
  doc.body.innerHTML = '<div id="retirement"></div><textarea></textarea><button id="sample"></button><div id="intro"></div><div id="loading"></div><div id="findings"><h1></h1><div id="calls"></div><div id="repair"></div><button id="again"></button></div><div class="ways"><a class="act-main"></a></div>';
  let receive!: (event: { data: unknown }) => void;
  class Reader {
    set onmessage(listener: typeof receive) { receive = listener; }
    postMessage() {}
  }
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Worker', Reader);
  vi.stubGlobal('ENGINE_BYTES', 1);
  vi.stubGlobal('SCAN_BYTES', 1);
  try {
    await import('../home.ts');
    const sample = doc.getElementById('sample');
    if (!(sample instanceof browser.HTMLButtonElement)) throw Error('Missing sample button');
    sample.click();
    await Promise.resolve();
    const finding: Finding = {
      id: 'one', group: 'retiring', location: 'src/app.ts:1', address: 'GET /wiki/rest/api/content/123', day: null, notices: [], why: null,
    };
    receive({ data: { kind: 'list', findings: [finding], untraced: [], more: 0, issues: [], builtAt: '2026-12-13' } });
    const note = 'NOT PROVEN. Checked on recorded Confluence answers from our test site, not yours. Page and blog post IDs only.';
    receive({ data: { kind: 'repair', id: 'one', result: { kind: 'patched', recipe: 'C1', diff: note + '\n\n' } } });
    const patch = doc.getElementById('repair')!;
    expect(patch.textContent).toContain(note);
    expect(patch.textContent).toContain('Copy patch');
    expect(patch.querySelector('a')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    await browser.happyDOM.close();
  }
});
