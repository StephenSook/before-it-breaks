// Turns the app's own log into a record of checks on a real Jira. Every number in the record comes from the log.
//
// usage: forge logs -e development --since 30m --limit 400 | node scripts/save-runs.mjs <commit> <first proof,...> --out <file>
// Use --out for an existing record. Shell redirection truncates it before the log is checked.
//
// The log holds counts, times and short ids of our own. It has no text from Jira, no site and no person in it.

import { readFileSync, writeFileSync } from 'node:fs';

const [commit, only, flag, out, ...rest] = process.argv.slice(2);
if (!/^[0-9a-f]{7,40}$/.test(commit ?? '') || !only || (flag !== undefined && (flag !== '--out' || !out || rest.length))) {
  console.error('usage: node scripts/save-runs.mjs <commit> <proof,proof,...> [--out <file>], with the log on stdin');
  process.exit(2);
}

const rows = readFileSync(0, 'utf8')
  .split(/\r?\n/)
  .flatMap((line) => {
    const found = /^\W*INFO\s+(\S+Z)\s+\S+\s+(\{.*\})\s*$/.exec(line);
    return found ? [{ at: found[1], ...JSON.parse(found[2]) }] : [];
  });

const proofs = only.split(',').map((proof) => {
  const steps = rows.filter((row) => row.proof === proof).sort((a, b) => (a.at < b.at ? -1 : 1));
  const [start, walk, finish] = ['start', 'walk', 'finish'].map((name) => steps.find(({ step }) => step === name));
  if (!start || !walk || !finish) throw new Error(`The log does not hold all of check ${proof}.`);
  return {
    proof,
    startedAt: start.at,
    seconds: Math.round((Date.parse(finish.at) - Date.parse(start.at)) / 100) / 10,
    pointsEstimate: start.points,
    ...(finish.planted ? { brokenOnPurpose: finish.planted } : {}),
    repair: { result: finish.result, reason: finish.reason, hiddenItem: finish.control },
    addressOnly: { reason: finish.swap },
    ourCount: { items: walk.items, pages: walk.pages, failures: walk.failures },
    reads: steps.filter(({ statuses }) => statuses).map(({ step, state, requests, ms, statuses }) => ({ step, state, requests, ms, statuses })),
  };
});

const record = JSON.stringify({ commit, app: 'sample/', where: 'a real Jira Cloud site, one board', proofs }, null, 2);
if (out) writeFileSync(out, record + '\n');
else console.log(record);
