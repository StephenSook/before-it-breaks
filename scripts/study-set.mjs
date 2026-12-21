import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Lines that say something: at least 12 characters with a letter, spaces made single. */
function lineSet(text) {
  const out = new Set();
  for (const line of text.split(/\r?\n/)) {
    const plain = line.trim().replace(/\s+/g, ' ');
    if (plain.length >= 12 && /[A-Za-z]/.test(plain)) out.add(plain);
  }
  return out;
}
/** A copy shares at least half of the lines of the smaller file, and at least 10 lines. */
function isCopy(a, b) {
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const line of a) if (b.has(line)) common++;
  return common >= 10 && common / Math.min(a.size, b.size) >= 0.5;
}

/**
 * The known cases: the repositories our own tests are built on, the files we read there, and our own golden examples.
 * A file is left out when its repository is one of them, or when it is a copy of a known file or of a file left out.
 */
export function leaveOutKnown(corpus, index) {
  function source(folder, name) {
    const text = readFileSync(join(corpus, folder, name), 'utf8');
    if (!text.trim()) throw new Error('A study source file is empty.');
    return lineSet(text);
  }
  const repos = new Set(JSON.parse(readFileSync(join(corpus, 'known.json'), 'utf8')).repos.map((name) => name.toLowerCase()));
  const known = readdirSync(join(corpus, 'known')).map((name) => source('known', name));
  if (!repos.size || !known.length) throw new Error('The study needs the known cases.');
  const ours = [];
  for (const name of readdirSync(join(root, 'tests', 'golden', 'shapes'))) {
    const shape = JSON.parse(readFileSync(join(root, 'tests', 'golden', 'shapes', name), 'utf8'));
    if (!shape.files?.length) throw new Error('A golden example has no files.');
    for (const version of ['files', 'swap', 'cheap', 'fallback']) for (const file of shape[version] ?? []) ours.push(lineSet(file.text));
  }
  const breadth = JSON.parse(readFileSync(join(root, 'tests', 'golden', 'breadth.json'), 'utf8'));
  if (!ours.length || !breadth.length) throw new Error('The study needs both sets of golden examples.');
  for (const example of breadth) {
    for (const file of example.files) ours.push(lineSet(file.text));
  }
  const left = { byRepository: 0, byCopy: 0, ofOurExamples: 0 };
  const sets = new Map(index.map((row) => [row.sha, source('files', row.sha)]));
  const out = new Set();
  for (const row of index) {
    if (repos.has(row.repo.toLowerCase())) {
      out.add(row.sha);
      left.byRepository++;
    }
  }
  for (const row of index) {
    if (out.has(row.sha)) continue;
    const mine = sets.get(row.sha);
    if (known.some((one) => isCopy(mine, one)) || [...out].some((sha) => isCopy(mine, sets.get(sha)))) {
      out.add(row.sha);
      left.byCopy++;
    } else if (ours.some((one) => isCopy(mine, one))) {
      out.add(row.sha);
      left.ofOurExamples++;
    }
  }
  return { rows: index.filter((row) => !out.has(row.sha)), left };
}

// Hash the actual bytes, not an index id. Equal content must never be on both sides.
export function split(rows, bytes) {
  const ranked = rows.map((row) => [createHash('sha256').update(bytes(row)).digest('hex'), row.sha]);
  ranked.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const count = Math.max(1, Math.round(rows.length / 5));
  if (rows.length < 2 || new Set(rows.map(({ sha }) => sha)).size !== rows.length) throw new Error('Need distinct files for the study.');
  const last = ranked[count - 1][0];
  const held = ranked.filter(([hash]) => hash <= last);
  const holdout = new Set(held.map(([, sha]) => sha));
  const digest = createHash('sha256').update(held.map(([hash]) => hash).join('\n') + '\n').digest('hex');
  return { holdout, digest };
}

export function verifySplit(corpus, rows, seal = join(root, 'eval', 'holdout.sha256')) {
  const { holdout, digest } = split(rows, (row) => readFileSync(join(corpus, 'files', row.sha)));
  if (digest !== readFileSync(seal, 'utf8').trim()) throw new Error('The held-out files changed. Nothing was scored.');
  return holdout;
}
