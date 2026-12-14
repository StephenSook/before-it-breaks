import { expect, it } from 'vitest';
import { loadEngine } from '@bib/engine';
import { movedCounts } from './lib/moved-counts.mjs';

it('counts each app once and keeps missing totals out of the retirement figures', async () => {
  const engine = await loadEngine();
  const body = (name, answer) => `export async function ${name}() {
    const response = await requestJira('/rest/api/3/search/jql?jql=project%3DTEST');
    const page = await response.json();
    return ${answer};
  }`;
  const scan = text => engine.scan([{ path: 'app.js', text: "import { requestJira } from '@forge/bridge';\n" + text }]);
  const counts = { appsUsingNewCall: 0, appsWithMissingTotal: 0, missingTotalPlaces: 0 };
  const mixed = scan(body('list', 'page.total || 0') + body('size', '{ count: page.issues.length }') +
    "export function old() { return requestJira('/rest/api/3/search'); }");
  const { moved, retiring } = movedCounts(counts, mixed);
  expect(moved).toHaveLength(2);
  expect(retiring).toHaveLength(1);
  movedCounts(counts, scan(body('list', 'page.issues')));
  movedCounts(counts, scan("export function other() { return requestJira('/rest/api/3/issue/1'); }"));
  expect(counts).toEqual({ appsUsingNewCall: 2, appsWithMissingTotal: 1, missingTotalPlaces: 2 });
});
