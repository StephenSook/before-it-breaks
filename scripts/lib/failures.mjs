// Pick the lines that name a failed test out of a long program log, so a hosted
// check that keeps only the end of its log still says which tests failed.
const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const CROSS = '✘';

/** Lines that name a failure: Playwright's crossed lines and numbered failures with their error, and Vitest's FAIL lines. */
export function failureLines(text, limit = 160) {
  const lines = text.replace(COLOUR, '').split('\n');
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*\d+\) (\[|\S+\.(spec|test)\.\w+:\d+)/.test(line)) kept.push(...lines.slice(index, index + 40));
    else if (line.trimStart().startsWith(CROSS) || /^\s*FAIL\s/.test(line) || /^\s*\d+ (failed|flaky)\b/.test(line)) kept.push(line);
  }
  return kept.slice(0, limit);
}
