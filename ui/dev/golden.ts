// Development and tests only. Runs in Node, never in the page: it reads the golden files, works out each verdict
// with the reference rules, and keeps the answer text back, the way the real backend does.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CallFacts, EntryPoint, Patched, RefusalId, SourceFile, StepResult, Tagged, Verdict, Walk } from '@bib/contracts';
import { verdict } from '../../tests/reference/index.mjs';
import type { GoldenRefusal, GoldenShape, GoldenVerdict } from '../../tests/reference/golden-files.ts';

export interface PlayRow {
  id: string;
  name: string;
  /** Every read of this row, without its answer text, with the number a screen may show. */
  reads: StepResult[];
  walk: Walk | null;
  verdict: Verdict;
  pointsEstimate: number;
}

export interface PlayShape {
  id: string;
  name: string;
  files: SourceFile[];
  facts: CallFacts;
  entry: EntryPoint;
  args: unknown[];
  cheap: Patched;
  fallback: Patched | null;
}

export interface PlayRefusal {
  code: RefusalId;
  files: SourceFile[];
  message: string;
}

export interface Golden {
  rows: PlayRow[];
  shapes: PlayShape[];
  refusals: PlayRefusal[];
}

const golden = fileURLToPath(new URL('../../tests/golden/', import.meta.url));
const json = <T>(...parts: string[]): T => JSON.parse(readFileSync(join(golden, ...parts), 'utf8')) as T;
const folder = <T>(name: string): T[] =>
  readdirSync(join(golden, name))
    .filter((file) => file.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((file) => json<T>(name, file));

/** The number in an answer that a screen may show: the answer itself, or its `total` or `count`. */
export function shownIn(answerText: string | undefined): number | null {
  if (answerText === undefined) return null;
  const whole = (tagged: Tagged | undefined): number | null => {
    if (!tagged || tagged[0] !== 'n') return null;
    const n = Number(tagged[1]);
    return Number.isSafeInteger(n) ? n : null;
  };
  const answer = JSON.parse(answerText) as Tagged;
  if (answer[0] === 'n') return whole(answer);
  if (answer[0] !== 'o') return null;
  for (const name of ['total', 'count']) {
    const found = answer[1].find(([key]) => key === name);
    if (found) return whole(found[1]);
  }
  return null;
}

/** A unified diff of one file, three lines of context around each change. */
export function diffOf(before: SourceFile, after: SourceFile): string {
  const a = before.text.split('\n');
  const b = after.text.split('\n');
  // Longest common run of lines, from the end, so the walk below can go forward.
  const same: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      (same[i] as number[])[j] = a[i] === b[j] ? ((same[i + 1] as number[])[j + 1] as number) + 1 : Math.max((same[i + 1] as number[])[j] as number, (same[i] as number[])[j + 1] as number);
    }
  }
  const steps: { mark: ' ' | '-' | '+'; text: string; oldLine: number; newLine: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) steps.push({ mark: ' ', text: a[i] as string, oldLine: (i += 1), newLine: (j += 1) });
    else if (j < b.length && (i === a.length || ((same[i] as number[])[j + 1] as number) > ((same[i + 1] as number[])[j] as number))) steps.push({ mark: '+', text: b[j] as string, oldLine: i, newLine: (j += 1) });
    else steps.push({ mark: '-', text: a[i] as string, oldLine: (i += 1), newLine: j });
  }
  const changed = steps.map((step, at) => (step.mark === ' ' ? -1 : at)).filter((at) => at >= 0);
  if (changed.length === 0) return '';
  const hunks: [number, number][] = [];
  for (const at of changed) {
    const last = hunks.at(-1);
    if (last && at - 3 <= last[1] + 3) last[1] = at;
    else hunks.push([at, at]);
  }
  const lines = [`--- a/${before.path}`, `+++ b/${after.path}`];
  for (const [first, last] of hunks) {
    const part = steps.slice(Math.max(0, first - 3), Math.min(steps.length, last + 4));
    const head = part[0] as (typeof steps)[number];
    const oldStart = head.mark === '+' ? head.oldLine + 1 : head.oldLine;
    const newStart = head.mark === '-' ? head.newLine + 1 : head.newLine;
    lines.push(`@@ -${oldStart},${part.filter(({ mark }) => mark !== '+').length} +${newStart},${part.filter(({ mark }) => mark !== '-').length} @@`);
    for (const { mark, text } of part) lines.push(`${mark}${text}`);
  }
  return `${lines.join('\n')}\n`;
}

function patchOf(shape: GoldenShape, level: 'cheap' | 'fallback', files: SourceFile[], holdsTotal: boolean): Patched {
  const diff = files.map((file) => diffOf(shape.files.find(({ path }) => path === file.path) ?? { path: file.path, text: '' }, file)).join('');
  const usesApproximate = files.some(({ text }) => text.includes('approximate-count'));
  return {
    kind: 'patched',
    recipe: shape.recipe,
    level,
    files,
    diff,
    patchSha256: createHash('sha256').update(diff).digest('hex'),
    needs: shape.needs,
    usesApproximate,
    mustCatch: usesApproximate ? ['item', 'count'] : ['item'],
    holdsTotal,
  };
}

const NO_FACTS = { scopes: [], unread: [], refusalFacts: { writesThenSearches: false, alsoDataCenter: false, connectSignIn: false } };

function shapeOf(shape: GoldenShape): PlayShape {
  const facts = { ...NO_FACTS, ...shape.facts, id: `${shape.id}:${String(shape.facts.file)}:${String(shape.facts.line)}` } as CallFacts;
  // The offset loop keeps the old catalogue id even though the code already uses the replacement.
  if (shape.id === 'S14') facts.call = { ...facts.call, entryId: 'GET /rest/api/3/search' };
  const holdsTotal = facts.reads.total === 'number';
  return {
    id: shape.id,
    name: shape.name,
    files: shape.files,
    facts,
    entry: shape.entry,
    args: shape.args,
    cheap: patchOf(shape, 'cheap', shape.cheap, holdsTotal),
    fallback: shape.fallback === null ? null : patchOf(shape, 'fallback', shape.fallback, holdsTotal),
  };
}

function rowOf(row: GoldenVerdict): PlayRow {
  const found = verdict(row.pins, row.needs, row.runs, row.walk);
  // A row is only played when the reference rules give the verdict the golden file asks for.
  if (found.result !== row.want.result || found.reason !== row.want.reason) throw new Error(`${row.id}: the reference rules say ${found.reason}, the file says ${row.want.reason}`);
  return {
    id: row.id,
    name: row.name,
    reads: row.runs.map(({ answerText, ...run }) => ({ run, shown: shownIn(answerText) })),
    walk: row.walk,
    verdict: found,
    pointsEstimate: row.runs.reduce((sum, run) => sum + run.pointsEstimate, 0) + (row.walk?.items ?? 0),
  };
}

export function loadGolden(): Golden {
  return {
    rows: json<GoldenVerdict[]>('verdicts.json').map(rowOf),
    shapes: folder<GoldenShape>('shapes').map(shapeOf),
    refusals: folder<GoldenRefusal>('refusals').map(({ files, want }) => ({ code: want.code, files, message: want.message })),
  };
}
