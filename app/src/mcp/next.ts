import type { Entry } from '@bib/contracts';
import { addressDetails } from '../../../ui/src/untraced.ts';
import { historyOf } from '../deliver/history.ts';
import { ownerOf } from '../proof/check.ts';
import { sha256 } from '../proof/hash.ts';
import { PLANTED } from '../proof/planted.ts';
import { SIMULATED } from '../proof/retired.ts';
import { sourceName } from '../proof/source.ts';
import type { Home, LastCheck, LastScan } from './last.ts';

const first = 'Run a check first.';
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const confluence = (entry: Entry) => entry.path.startsWith('/wiki/') || ('product' in entry && entry.product === 'confluence');

function dateOf(entry: Entry, now: number) {
  const date = entry.planFor;
  if (!date || !Number.isFinite(Date.parse(date)) || !/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) return;
  const from = (source: 'spec' | 'header') => entry.dates.some(d => d.source === source && d.date === date);
  const header = confluence(entry) ? 'the Confluence response header' : 'the Jira response header';
  const sources = [from('header') && header, from('spec') && 'the Atlassian API specification'].filter(Boolean);
  if (!sources.length) return;
  const detail = day.format(new Date(date)) + ', from ' + sources.join(' and ');
  return { date, say: now >= Date.parse(date) ? 'The removal date has passed (' + detail + ').' : 'Plan for ' + detail + '.' };
}

function manualCheck(row: LastScan['untraced'], entries: Map<string, Entry>) {
  if (!row) return '';
  const fallback = 'Open the scan page to check untraced addresses by hand.';
  if (row === true) return fallback;
  const entry = entries.get(row.entryId);
  if (!entry) return fallback;
  const methods = addressDetails([...entries.values()], entry.path).map(({ method, date, choices }) =>
    [method, date ?? 'date unknown', ...choices].join(' '));
  const more = row.count > 1 ? ` and ${row.count - 1} more` : '';
  return `Check ${entry.path} in ${row.file}, line ${row.line}${more} by hand on the scan page. ${methods.join('. ')}.`;
}

export async function nextAnswer(env: Home) {
  const { tools, kv, person } = env;
  tools.log({ step: 'next-breaks' });
  const salt = await kv.get('salt');
  const empty = { known: false, complete: false, say: first };
  if (typeof salt !== 'string') return empty;
  const owner = ownerOf(salt, person);
  const scan = (await tools.store.openOwn(owner, 'last-scan') ?? await tools.store.openOwn(owner, 'last-sample')) as LastScan | undefined;
  if (scan?.owner !== owner) return empty;
  const source = sourceName(scan) ?? 'Previous scan. Source unknown.';
  const entries = new Map(tools.catalogue.entries.map(e => [e.id, e]));
  const now = tools.clock();
  const calls = scan.calls.flatMap(location => {
    const entry = entries.get(location.entryId);
    if (!entry || entry.status === 'withdrawn') return [];
    return [{ location, entry, plan: dateOf(entry, now) }];
  });
  calls.sort((a, b) => (a.plan?.date ?? 'z').localeCompare(b.plan?.date ?? 'z'));
  const earliest = calls[0];
  const manual = manualCheck(scan.untraced, entries);
  const partial = scan.skipped ? `We skipped ${scan.skipped} code ${scan.skipped === 1 ? 'file' : 'files'}.` : 'The scan could not read everything.';
  if (!earliest && manual) return { known: true, complete: false, say: source + ' ' + manual + (scan.partial ? ' ' + partial : '') };
  // Calls that Atlassian no longer lists are not a gap in the scan, so they never get the could-not-read words.
  if (!earliest) return { known: true, complete: false, say: source + ' ' + (scan.partial
    ? partial + ' Open the scan page to check what we could not read.'
    : scan.calls.length ? "The calls your last scan found are no longer on Atlassian's list. Scan again to check."
      : 'Your last scan found no retiring calls.') };
  const last = await tools.store.openOwn(owner, scan.sourceKind ? 'last-check:' + scan.scanId : 'last-check') as LastCheck | undefined;
  const history = last && await historyOf(env, last.proofId);
  // When dates tie, show the exact location that the person checked.
  const checked = history && !history.running && history.proof.scanId === scan.scanId && history.summary.at === last?.at
    ? sha256(history.proof.callId) : undefined;
  const { location, entry, plan } = calls.find(c => c.plan?.date === earliest.plan?.date && c.location.callHash === checked) ?? earliest;
  const lines = [source, entry.method + ' ' + entry.path + ' is in ' + location.file + ', line ' + location.line + '.',
    plan?.say ?? 'Atlassian has not given a firm date.'];
  if (plan && plan.date !== location.date) lines.push('The date changed since your scan.');
  if (manual) lines.push(manual);
  if (scan.partial) lines.push(partial);
  if (confluence(entry)) {
    if (location.confluenceRead) lines.push('We checked this repair on recorded Confluence answers.');
    lines.push('NOT PROVEN. We cannot run a live Confluence check here.');
    return { known: true, complete: false, say: lines.join(' ') };
  }
  if (!history || history.running || checked !== location.callHash || history.proof.facts.call.entryId !== entry.id) {
    return { known: true, complete: false, say: [...lines, first].join(' ') };
  }
  const { summary, proof } = history;
  if (proof.origin !== 'live') lines.push(SIMULATED);
  if (proof.planted) lines.push(PLANTED);
  lines.push('Your last check found ' + summary.word + '.');
  if (summary.cautions.includes('asked-as-you-not-as-the-app')) lines.push('We checked as you. The result as the app is NOT PROVEN.');
  if (summary.scope === 'call') lines.push('Only the call was checked. Your code was not run.');
  if (history.approximate) lines.push('The Jira count is approximate.');
  lines.push(summary.receipt ? 'Receipt: ' + summary.receipt : 'No receipt is available.');
  return { known: true, complete: !!plan && !scan.partial && !manual, proofId: summary.proofId, say: lines.join(' ') };
}
