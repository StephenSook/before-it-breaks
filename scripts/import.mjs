// Copies the public fields of our research catalogue into the repo.
//
//   node scripts/import.mjs <catalogue.json> [--out <file>] [--names <file>]
//
// Every field in the file must be on one of two lists: COPY goes into the repo, LEAVE_OUT stays private. A field on
// neither list stops the copy, so nothing new can slip in. It also stops when a private word or a Jira site's address
// is in the result, and when the list of private words is not there: a check that could not run is a failure.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(import.meta.dirname, '..');
const VALUE = 'value'; // text, a number, true, false or null, or a list of those

const COPY = {
  built_at: VALUE,
  sources: {
    specs: [{ name: VALUE, url: VALUE, fetched_at_utc: VALUE, bytes: VALUE, sha256: VALUE, version: VALUE }],
    changelog: { started_utc: VALUE, ended_utc: VALUE, total_reported: VALUE, unique: VALUE },
  },
  records: [
    {
      id: VALUE,
      method: VALUE,
      path: VALUE,
      product: VALUE,
      status: VALUE,
      changes: VALUE,
      notice_date: VALUE,
      announced_dates: [{ date: VALUE, where: VALUE, published: VALUE }],
      times_moved: VALUE,
      current_date: VALUE,
      removal_notice_date: VALUE,
      words: { changelog: VALUE, changelog_note: VALUE, spec: VALUE, spec_note: VALUE },
      spec: {
        spec: VALUE,
        documented_today: VALUE,
        deprecated_flag: VALUE,
        date: VALUE,
        words: VALUE,
        x_changes: [{ type: VALUE, announced: VALUE, effective: VALUE, details: VALUE }],
      },
      live: {
        status: VALUE,
        checked_at: VALUE,
        header_date: VALUE,
        headers: { deprecation: VALUE, sunset: VALUE, link: VALUE, warning: VALUE },
      },
      sources_disagree: VALUE,
      replacement: VALUE,
      replacement_pairing: VALUE,
      drop_in: VALUE,
      compare: { wrapper_fields_lost: VALUE, query_params_lost: VALUE, query_params_added: VALUE },
    },
  ],
};

const LEAVE_OUT = new Set([
  'step_meanings',
  'recipe_cover',
  'sources.live_site',
  'records.internal',
  'records.block',
  'records.steps',
  'records.spec.last_archived_copy_with_it',
  'records.live.state',
  'records.live.tested_path',
  'records.live.error',
  'records.live.v2_status',
  'records.compare.old_schema_in_spec',
  'records.compare.new_schema_in_spec',
  'records.compare.fields_old',
  'records.compare.fields_new',
  'records.compare.list_wrapper',
  'records.compare.item_fields_lost_count',
  'records.compare.item_fields_lost',
  'records.compare.item_field_type_changed',
  'records.compare.query_params_newly_required',
  'records.compare.body_fields_lost',
  'records.compare.body_compared',
]);

class Stop extends Error {}

function copy(value, rule, at) {
  if (value === null) return null;
  if (rule === VALUE) {
    if ([value].flat().some((one) => typeof one === 'object' && one !== null)) {
      throw new Stop(`The field ${at} holds more fields. Put each of them on a list first.`);
    }
    return value;
  }
  if (Array.isArray(rule)) {
    if (!Array.isArray(value)) throw new Stop(`The field ${at} must be a list.`);
    return value.map((one) => copy(one, rule[0], at));
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Stop(`The field ${at} must hold fields.`);
  const out = {};
  for (const [name, inner] of Object.entries(value)) {
    const field = at ? `${at}.${name}` : name;
    if (LEAVE_OUT.has(field)) continue;
    if (!Object.hasOwn(rule, name)) {
      throw new Stop(`The field ${field} is on no list. Decide if it is public, then add it to COPY or LEAVE_OUT.`);
    }
    out[name] = copy(inner, rule[name], field);
  }
  return out;
}

function privateWords(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Stop('The list of private words is missing, so we could not check for them.');
  }
  const lines = text.split(/\r?\n/).map((line) => line.trim().toLowerCase());
  const words = lines.filter((line) => line !== '' && !line.startsWith('#'));
  if (words.length === 0) throw new Stop('The list of private words is empty, so we could not check for them.');
  return words;
}

/** Says where a private word is, never which one. */
function checkWords(value, words, at) {
  if (typeof value === 'string') {
    const text = value.toLowerCase();
    if (words.some((word) => text.includes(word))) throw new Stop(`A private word is in ${at}.`);
    if (/[\w-]+\.atlassian\.net/.test(text.replaceAll('your-domain.atlassian.net', ''))) {
      throw new Stop(`The address of a Jira site is in ${at}.`);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [name, inner] of Object.entries(value)) checkWords(inner, words, `${at}.${name}`);
  }
}

/** Plain ASCII, so a special character in Atlassian's own words stays exact and still passes the banned-character check. */
function toText(value) {
  const escaped = (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`;
  return `${JSON.stringify(value, null, 2).replace(/[\u007f-\uffff]/g, escaped)}\n`;
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, names: { type: 'string' } },
  });
  if (positionals.length !== 1) throw new Stop('Give the path of catalogue.json, and only that.');
  const found = JSON.parse(readFileSync(positionals[0], 'utf8'));
  if (!Array.isArray(found.records) || found.records.length === 0) throw new Stop('This file has no records.');
  const open = found.records.filter((record) => record.internal === false);
  const result = copy({ ...found, records: open }, COPY, '');
  checkWords(result, privateWords(values.names ?? path.join(ROOT, '.private/names.txt')), 'result');
  const out = values.out ?? path.join(ROOT, 'packages/catalogue/data/records.json');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, toText(result));
  console.log(`Copied ${open.length} public records. Left out ${found.records.length - open.length} that are not public.`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Stop ? `Nothing was copied. ${error.message}` : error);
  process.exitCode = 1;
}
