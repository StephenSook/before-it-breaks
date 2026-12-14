import type { RunRecord } from '@bib/contracts';
import { hashParts } from '../proof/hash.ts';

// Code can put everything that it has read into an address, also the title of a work item. The record of a read stays for
// 90 days, and no text from Jira may stay that long. So of an address we keep the words that Jira itself uses there. They
// say which call it was. Everything else becomes a short hash that nobody outside this install can work out.

const WORDS = new Set(
  'rest api agile software issue issues board backlog sprint epic none search jql approximate-count project comment worklog attachment attachments transitions assignee watchers votes notify properties remotelink issueLink bulk version component user myself mypermissions field filter dashboard workflow workflows workflowscheme status priority resolution role group label webhook expression eval changelog createmeta issuetypes rank move'.split(' '),
);
const VERSION = /^(?:\d(?:\.\d)?|latest)$/;
const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export function hidePath(path: string, salt: string): string {
  const [place = '', query] = path.split(/\?(.*)/s);
  const hide = (part: string): string => `~${hashParts(['path', salt, part]).slice(0, 8)}`;
  // `/rest/api/3/issue/A-1`: the version is the third part, and only there is a number one of Jira's own words.
  const parts = place.split('/').map((part, n) => (part === '' || WORDS.has(part) || (n === 3 && VERSION.test(part)) ? part : hide(part)));
  return parts.join('/') + (query === undefined ? '' : `?${hide(query)}`);
}

/** Code can also call its verb whatever it likes. */
const verb = (method: string): string => (method === '' || VERBS.includes(method.toUpperCase()) ? method : 'OTHER');

/** True when there is an address in this record. */
export const hasPaths = ({ failures, wantedWrites, refusals, hid }: RunRecord): boolean => failures.length + wantedWrites.length + refusals.length > 0 || hid !== undefined;

/** The same record for as long as we like. A verdict reads the role, the kind, the reason and the number of these, so it stays the same. */
export function withoutPaths(run: RunRecord, salt: string): RunRecord {
  const { failures, wantedWrites, refusals, hid } = run;
  const path = (one: { path: string }): { path: string } => ({ path: hidePath(one.path, salt) });
  return {
    ...run,
    failures: failures.map((one) => ({ ...one, ...path(one) })),
    wantedWrites: wantedWrites.map((one) => ({ ...one, method: verb(one.method), ...path(one) })),
    // The detail is a sentence for the person who sees the read. It can name a file, a package or an address.
    refusals: refusals.map((one) => ({ ...one, method: verb(one.method), ...path(one), detail: '' })),
    ...(hid === undefined ? {} : { hid: { ...hid, inCall: hidePath(hid.inCall, salt) } }),
  };
}
