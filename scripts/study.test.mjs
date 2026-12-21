import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { split } from './study-set.mjs';
import { afterAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const made = [];
afterAll(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }); });

const OWNER = 'zzplantedowner';
const REPO = `${OWNER}/zzplantedrepo`;
const PATH = 'src/zzplanted-secret-place.js';
const LINE = '// zzplanted line that must never leave the private folder';

const repaired = `import api, { route } from '@forge/api';
${LINE}
export async function countAll() {
  const response = await api.asUser().requestJira(route\`/rest/agile/1.0/board/1/issue?maxResults=50\`);
  const page = await response.json();
  return page.total;
}
`;
const onlyText = `// See /rest/api/3/search for the old way. Nothing here asks Jira.
export const zzplantedNote = 'nothing';
`;
const known = `import api, { route } from '@forge/api';
export async function knownCaseOne() {
  const answer = await api.asUser().requestJira(route\`/rest/agile/1.0/sprint/7/issue\`);
  const body = await answer.json();
  const shownTotal = body.total || 0;
  const rows = body.issues.map((one) => one.key);
  const done = rows.filter((key) => key.startsWith('DONE'));
  const open = rows.filter((key) => !key.startsWith('DONE'));
  const label = 'Known case with a missing total';
  const summary = { shownTotal, done: done.length, open: open.length };
  const message = 'Showing ' + rows.length + ' of ' + shownTotal;
  console.log(label, message);
  return { summary, message, rows };
}
`;

/** A private folder in the shape the study reads, with fake names planted in every place a name could be. */
function fakeCorpus(owner = OWNER, text = onlyText) {
  const folder = mkdtempSync(join(tmpdir(), 'study-test-'));
  made.push(folder);
  mkdirSync(join(folder, 'files'));
  mkdirSync(join(folder, 'known'));
  const rows = [
    { repo: `${owner}/zzplantedrepo`, path: PATH, sha: 'a1', text: repaired },
    { repo: `${owner}/zzplantedtext`, path: 'lib/zzplanted-notes.ts', sha: 'b2', text },
    { repo: 'zzknownowner/zzknowncase', path: 'src/zzknown-one.js', sha: 'c3', text: known },
    { repo: 'zzcopyowner/zzcopiedcase', path: 'src/zzcopy-one.js', sha: 'd4', text: known.replace('knownCaseOne', 'copiedCase') },
  ];
  for (const { sha, text } of rows) writeFileSync(join(folder, 'files', sha), text);
  writeFileSync(join(folder, 'index.json'), JSON.stringify(rows.map(({ repo, path, sha }) => ({ repo, path, sha, q: 'fake' }))));
  writeFileSync(join(folder, 'known.json'), JSON.stringify({ repos: ['zzknownowner/zzknowncase'] }));
  writeFileSync(join(folder, 'known', 'k01'), known);
  // Independent seal on the two eligible files, excluding the known case and its copy.
  const first = ['a1', 'b2'].map((id) => hash(join(folder, 'files', id))).sort()[0];
  writeFileSync(join(folder, 'seal'), createHash('sha256').update(first + '\n').digest('hex'));
  return folder;
}

const study = (args) => spawnSync(process.execPath, ['--experimental-transform-types', 'scripts/study.mjs', ...args, ...(args.length ? ['--seal', join(args[1], 'seal')] : [])], { cwd: root, encoding: 'utf8' });
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Labels every card as a real call, then writes the frozen hashes beside the labels. */
function label(folder) {
  const key = JSON.parse(readFileSync(join(folder, 'study', 'recall', 'key.json'), 'utf8'));
  const refusals = JSON.parse(readFileSync(join(folder, 'study', 'recall', 'refusal-key.json'), 'utf8'));
  writeFileSync(join(folder, 'study', 'recall', 'labels.json'), JSON.stringify(Object.fromEntries(key.map(({ card }) => [card, { real: true, why: 'call' }]))));
  writeFileSync(join(folder, 'study', 'recall', 'refusal-labels.json'), JSON.stringify(Object.fromEntries(refusals.map(({ card }) => [card, { right: true, why: 'fine' }]))));
  const frozen = join(folder, 'frozen.sha256');
  writeFileSync(frozen, `${hash(join(folder, 'study', 'recall', 'labels.json'))}  labels\n${hash(join(folder, 'study', 'recall', 'refusal-labels.json'))}  refusal labels\n`);
  return frozen;
}

describe('the quality study', () => {
  it('distinguishes the published draw from a separate draw on the same held-out files', () => {
    const report = JSON.parse(readFileSync(join(root, 'docs/numbers/study.json'), 'utf8'));
    const page = readFileSync(join(root, 'eval/README.md'), 'utf8');
    const frozen = readFileSync(join(root, 'eval/recall.sha256'), 'utf8').trim().split(/\r?\n/);
    const numbers = Object.fromEntries(report.numbers.map(({ id, value }) => [id, value]));
    expect(numbers['hand-labels-sha256']).toBe(frozen[0].split(' ')[0]);
    expect(numbers['refusal-labels-sha256']).toBe(frozen[1].split(' ')[0]);
    expect(numbers['hand-labels']).toBe(108 + 52);
    for (const text of [page, [report.rules.labels, ...report.limits].join(' ')]) {
      expect(text).toContain('This run repeats the 16 December draw.');
      expect(text).toContain('For a separate draw with a different finder, we carried over 52 finding labels unchanged from 16 December.');
      expect(text).toContain('file hash, line, address and group');
      expect(text).toContain('One automated reader labelled the 108 new cards in a single pass.');
      expect(text).toContain('39 of the 80 scored held-out labels, including 19 finder labels and 20 text labels');
      expect(text).toContain('all 20 refusal labels unchanged from 16 December');
      expect(text).toContain('One refusal card still showed the old X5 explanation');
      expect(text).toContain('Nobody checked any label a second time.');
      expect(text).toContain('looked at earlier held-out results while changing the finder');
      expect(text).toContain('scored the same held-out fifth more than once');
    }
  });

  it('recomputes the seal from file contents and stops before scoring a changed set', () => {
    const folder = fakeCorpus();
    const check = () => study(['--corpus', folder, '--stage', 'check']);
    expect(check().status).toBe(0);
    for (const id of ['a1', 'b2']) writeFileSync(join(folder, 'files', id), id);
    const changed = check();
    expect(changed.status).not.toBe(0);
    expect(changed.stderr).toContain('held-out files changed');
  }, 30_000);

  it('holds out the first fifth by SHA-256 in either index order', () => {
    const rows = Array.from({ length: 13 }, (_, sha) => ({ sha }));
    const bytes = (row) => String(row.sha);
    const ranked = rows.map((row) => createHash('sha256').update(bytes(row)).digest('hex')).sort();
    const expected = createHash('sha256').update(ranked.slice(0, 3).join('\n') + '\n').digest('hex');
    expect(split(rows, bytes).digest).toBe(expected);
    expect(split(rows.reverse(), bytes).digest).toBe(expected);
  });

  it('excludes earlier cards even when their classification could change', () => {
    const folder = fakeCorpus();
    mkdirSync(join(folder, 'study'));
    writeFileSync(join(folder, 'study', 'key.json'), JSON.stringify([{ sha: 'b2', line: 1, group: 'finder' }]));
    const sample = study(['--corpus', folder, '--stage', 'sample']);
    expect(sample.status, sample.stderr).toBe(0);
    const cards = JSON.parse(readFileSync(join(folder, 'study', 'recall', 'key.json'), 'utf8'));
    expect(cards.map(({ sha }) => sha)).toEqual(['a1']);
  }, 30_000);

  it.each([
    ['known/k01', undefined], ['known/k01', ''], ['known.json', '{"repos":[]}'],
    ['files/c3', undefined], ['files/c3', '  '], ['index.json', '[]'], ['study/key.json', '[]'],
  ])('preserves the draw when %s is missing or empty (%j)', (path, data) => {
    const folder = fakeCorpus();
    const recall = join(folder, 'study', 'recall');
    mkdirSync(recall, { recursive: true });
    writeFileSync(join(recall, 'key.json'), 'previous key');
    if (data === undefined) rmSync(join(folder, path));
    else writeFileSync(join(folder, path), data);
    const sample = study(['--corpus', folder, '--stage', 'sample']);
    expect(sample.status, sample.stderr).toBe(1);
    expect(readFileSync(join(recall, 'key.json'), 'utf8')).toBe('previous key');
    expect(existsSync(join(recall, 'cards.txt'))).toBe(false);
  }, 30_000);

  it('refuses to run without the private folder, and writes nothing', () => {
    const run = study([]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--corpus');
  });

  it('writes counts and never a name, a path or a line of the private files', () => {
    const folder = fakeCorpus();
    const sample = study(['--corpus', folder, '--stage', 'sample']);
    expect(sample.status, sample.stderr).toBe(0);
    const frozen = label(folder);
    const out = join(folder, 'study.json');
    const score = study(['--corpus', folder, '--frozen', frozen, '--out', out]);
    expect(score.status, score.stderr).toBe(0);
    const written = readFileSync(out, 'utf8');
    const numbers = Object.fromEntries(JSON.parse(written).numbers.map(({ id, value }) => [id, value]));
    // The controls: the study did read, draw, leave out and run, so a clean output is not an empty one.
    expect(numbers['known-cases-left-out']).toBe(2);
    expect(numbers['files-studied']).toBe(2);
    expect(numbers['finder-hits']).toBe(1);
    expect(numbers['text-lines-not-reported']).toBe(1);
    expect(numbers['hand-labels']).toBe(2);
    const { parts, seal, rules, limits } = JSON.parse(written);
    expect(rules.labels).toBeUndefined();
    expect(limits).toContain('Nobody checked any label a second time.');
    expect(limits.join(' ')).not.toMatch(/same held-out fifth|16 December|39 of the 80|old X5/);
    expect(parts.dev.unresolved + parts.holdout.unresolved).toBe(0);
    expect(parts.dev.missedInCleanFiles + parts.holdout.missedInCleanFiles).toBe(1);
    expect(parts.dev.missedWithWarning + parts.holdout.missedWithWarning).toBe(0);
    expect(seal).toBe(readFileSync(join(folder, 'seal'), 'utf8'));
    expect(parts.dev.files).toBe(1);
    expect(parts.holdout.files).toBe(1);
    expect(parts.dev.textDraw + parts.holdout.textDraw).toBe(1);
    expect(parts.dev.finderDraw + parts.holdout.finderDraw).toBe(1);
    expect(numbers['forge-calls-repaired']).toBe(1);
    expect(numbers['box-same'] + numbers['box-different'] + numbers['box-not-proven']).toBe(1);
    for (const text of [written, sample.stdout, sample.stderr, score.stdout, score.stderr]) {
      for (const secret of [REPO, OWNER, 'zzplantedrepo', 'zzplantedtext', PATH, 'zzplanted-secret-place', 'zzplanted-notes', LINE, 'zzplantedNote',
        'zzknownowner', 'zzknowncase', 'zzcopyowner', 'zzcopiedcase', 'knownCaseOne', 'copiedCase']) {
        expect(text).not.toContain(secret);
      }
    }
  }, 180_000);

  it('counts a missed request with a warning separately from a miss in a clean file', () => {
    const folder = fakeCorpus(OWNER, "requestJira(unknown); // /rest/api/3/search");
    const sample = study(['--corpus', folder, '--stage', 'sample']);
    expect(sample.status, sample.stderr).toBe(0);
    const out = join(folder, 'study.json');
    const score = study(['--corpus', folder, '--frozen', label(folder), '--out', out]);
    expect(score.status, score.stderr).toBe(0);
    const { parts } = JSON.parse(readFileSync(out, 'utf8'));
    const part = Object.values(parts).find(({ textDraw }) => textDraw === 1);
    expect(part).toMatchObject({ missed: 1, unresolved: 1, missedWithWarning: 1, missedInCleanFiles: 0 });
  }, 180_000);

  it('refuses to write when a name of the private folder would be in the output', () => {
    // "numbers" is a word the output always holds. A repository owner with that name must stop the write.
    const folder = fakeCorpus('numbers');
    expect(study(['--corpus', folder, '--stage', 'sample']).status).toBe(0);
    const out = join(folder, 'study.json');
    const score = study(['--corpus', folder, '--frozen', label(folder), '--out', out]);
    expect(score.status).not.toBe(0);
    expect(score.stderr).toContain('Nothing was written');
    for (const path of ['same.json', 'outcomes.json']) {
      expect(existsSync(join(folder, 'study', 'recall', path))).toBe(false);
    }
    expect(existsSync(out)).toBe(false);
  }, 180_000);

  it('refuses labels that were changed after they were frozen', () => {
    const folder = fakeCorpus();
    expect(study(['--corpus', folder, '--stage', 'sample']).status).toBe(0);
    const frozen = label(folder);
    writeFileSync(join(folder, 'study', 'recall', 'labels.json'), '{}');
    const score = study(['--corpus', folder, '--frozen', frozen, '--out', join(folder, 'study.json')]);
    expect(score.status).toBe(2);
    expect(score.stderr).toContain('not the ones that were frozen');
  }, 180_000);
});
