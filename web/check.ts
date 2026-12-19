import { CHECKER_URL, type PullRequest } from '../packages/contracts/src/index.ts';
import { badgeUrl } from './badge.ts';
import { load } from './load.ts';
import { RECORDED_SET, SHOWCASE } from './recorded.ts';
import {
  approximate, changeOne, countedNote, filled, longDay, pullLabel, readReceipt, setProblems, type CheckedReceipt, type Field, type Report,
} from './verify.ts';

const output = document.querySelector<HTMLElement>('#result')!;
const notes = document.querySelector<HTMLElement>('#notes')!;
const privacy = document.querySelector<HTMLElement>('#privacy')!;
const button = document.querySelector('button')!;
const labels: Record<Field, string> = { old: 'App today', new: 'Repaired', counted: 'Counted one by one' };
const label = (field: Field, record: Report) => field === 'new' && record.pullRequest ? "The pull request's version" : labels[field];
const maxSites = 5;

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', name = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = name;
  parent.append(element);
  return element;
}

function plot(parent: HTMLElement, value: number | null, top: number) {
  const frame = add(parent, 'div', '', 'frame field');
  frame.setAttribute('aria-hidden', 'true');
  // One scale across the three bars.
  add(frame, 'div', '', 'squares').style.setProperty('--filled', filled(value, top));
}

function showPull(parent: HTMLElement, pull: PullRequest) {
  const fold = add(parent, 'details', '', 'item-fold');
  add(fold, 'summary', 'Pull request ' + pullLabel(pull));
  add(fold, 'p', pull.url);
  add(fold, 'p', pull.headSha);
}

function showDetails(parent: HTMLElement, fields: NonNullable<CheckedReceipt['fields']>, madeAt: number) {
  const fold = add(parent, 'details', '', 'item-fold');
  add(fold, 'summary', 'Details');
  add(fold, 'p', 'Checked ' + longDay(madeAt) + ' ' + new Date(madeAt).toISOString().slice(11, 23) + ' UTC');
  if (fields.callEnds !== null) add(fold, 'p', 'Call ends ' + longDay(fields.callEnds));
  for (const [label, bytes] of [['Code', fields.source], ['Patch', fields.patch]] as const) {
    // An all-zero hash marks a missing fingerprint. Shorten only for display.
    if (!/[^\0]/.test(bytes)) continue;
    const short = Array.from(bytes.slice(0, 6), c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    add(fold, 'p', label + ' fingerprint ' + short);
  }
  add(fold, 'p', 'Signing key ' + fields.keyName);
}

function show(record: Report, fields: CheckedReceipt['fields'], receipt: string, edit?: Field) {
  const { word, message, madeAt, agedDays, shown, scope, cautions } = record;
  const title = add(output, 'h1', word, 'mark');
  title.id = 'word';
  title.dataset.word = word;
  if (message) add(output, 'p', message, 'lead');
  if (madeAt === undefined || !shown || !fields) {
    if (word === 'NOT SIGNED BY US') add(output, 'p', 'We do not know the key that signed this receipt.');
    if (word === 'CHANGED AFTER SIGNING') add(output, 'p', 'The signature does not match this receipt.');
    return;
  }
  const row = add(output, 'div', '', 'byline');
  const repository = record.pullRequest?.url.split('/').slice(3, 5).join('/');
  add(row, 'bdi', fields.app.trim() || repository || 'Jira check');
  add(row, 'time', longDay(madeAt)).dateTime = new Date(madeAt).toISOString().slice(0, 10);
  if (record.pullRequest) showPull(output, record.pullRequest);
  const board = add(output, 'div', '', 'counts');
  const top = Math.max(...Object.values(shown).map(n => n ?? 0));
  for (const field of Object.keys(labels) as Field[]) {
    const figure = add(board, 'figure');
    const value = shown[field];
    const wrong = edit === field || (word === 'DIFFERENT ANSWER' && field === 'new');
    figure.classList.toggle('wrong', wrong);
    figure.classList.toggle('absent', value === null);
    if (field === edit) figure.dataset.edited = '';
    add(figure, 'figcaption', label(field, record));
    plot(figure, value, top);
    const number = add(figure, 'strong', value?.toLocaleString('en-US') ?? 'No count', 'num');
    if (value === null || value >= 100_000) number.classList.add('long');
    // A wrong count is crossed out by the style sheet. The word says the same to a person who does not see the cross.
    if (wrong) add(figure, 'span', field === edit ? 'Changed' : 'Different');
  }
  button.hidden = !Object.values(shown).some(n => n !== null);
  button.textContent = edit ? 'Show original' : 'Change one number';
  if (edit) {
    add(notes, 'p', 'You changed one number in a copy. The signature no longer matches.');
    return;
  }
  showDetails(notes, fields, madeAt);
  offerBadge(receipt);
  offerAnother();
  const version = record.pullRequest ? "the pull request's version" : 'the repair';
  add(notes, 'p', scope === 'call'
    ? 'We checked one Jira call. Your code was not run.'
    : 'We compared what the original code and ' + version + ' returned for one input, person and time.');
  if (cautions.includes('asked-as-you-not-as-the-app')) {
    add(notes, 'p', 'Asked as you: ' + word);
    add(notes, 'p', 'Asked as the app: NOT PROVEN');
  }
  showCountNotes(notes, record);
  add(notes, 'p', 'Signed by our app. It shows this receipt was not changed. It does not prove our app is right.');
  add(notes, 'p', agedDays === 0 ? 'Under a day old.' : agedDays + (agedDays === 1 ? ' day old.' : ' days old.'));
}

function showCountNotes(parent: HTMLElement, record: Report) {
  for (const text of [approximate(record), countedNote(record)]) {
    if (text) add(parent, 'p', text, 'quiet');
  }
}

function showSet(rows: CheckedReceipt[]) {
  const problems = setProblems(rows);
  const valid = problems.every(list => !list.length);
  const first = rows[0]!.record;
  const sharedCaution = rows.every(({ record }) =>
    approximate(record) === approximate(first) && countedNote(record) === countedNote(first));
  const name = first.pullRequest ? 'One pull request' : 'One repair';
  add(output, 'h1', valid ? name + ', ' + rows.length + ' sites' : 'Set not proven', 'ask');
  if (valid && first.pullRequest) showPull(output, first.pullRequest);
  rows.forEach(({ record, fields }, index) => {
    const { word, madeAt, shown } = record;
    const row = add(output, 'article', '', 'site-row');
    const heading = add(row, 'div');
    add(heading, 'h2', 'Site ' + (index + 1));
    if (madeAt !== undefined) add(heading, 'time', longDay(madeAt)).dateTime = new Date(madeAt).toISOString().slice(0, 10);
    add(heading, 'p', word, 'mark');
    if (shown) {
      if (!valid && record.pullRequest) showPull(heading, record.pullRequest);
      const counts = add(row, 'dl');
      for (const field of Object.keys(labels) as Field[]) {
        const pair = add(counts, 'div');
        add(pair, 'dt', label(field, record));
        add(pair, 'dd', shown[field]?.toLocaleString('en-US') ?? 'No count', 'num');
      }
      const scope = record.scope === 'call' ? 'One Jira call only.' : '';
      const who = record.cautions.includes('asked-as-you-not-as-the-app') ? 'Asked as you.' : '';
      const note = [scope, who].filter(Boolean).join(' ');
      if (note) add(row, 'p', note, 'quiet');
      if (!sharedCaution) showCountNotes(row, record);
      if (fields && madeAt !== undefined) showDetails(row, fields, madeAt);
    }
    for (const problem of problems[index]!) add(row, 'p', problem, 'problem');
  });
  if (sharedCaution) showCountNotes(output, first);
  if (!valid) return;
  add(output, 'p', 'Your browser checked the signatures.', 'quiet');
  offerCopy(location.href);
  if (rows.length < maxSites) offerAnother();
}

function offerCopy(link: string) {
  const copy = add(output, 'button', 'Copy set link', 'act act-main');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link);
      copy.textContent = 'Copied';
    } catch {
      if (!copy.isConnected) return;
      const field = add(output, 'input');
      field.readOnly = true;
      field.setAttribute('aria-label', 'Set link');
      field.value = link;
      copy.textContent = 'Select set link';
      copy.onclick = () => field.select();
      field.focus();
      field.select();
    }
  };
}

function offerAnother() {
  const more = add(notes, 'details', '', 'item-fold');
  add(more, 'summary', 'Add a receipt from another site');
  receiptField(more, location.hash.slice(1) + '~');
}

function offerBadge(receipt: string) {
  const fold = add(notes, 'details', '', 'item-fold badge');
  add(fold, 'summary', 'Make a badge');
  fold.ontoggle = () => {
    if (!fold.open || fold.querySelector('input')) return;
    add(fold, 'p', 'Opening this badge or preview link sends the receipt to our server.');
    // Plain text only. Even opening this panel offline must work without requesting the image.
    const markdown = '[![before it breaks](' + badgeUrl(receipt) + ')](' + CHECKER_URL + receipt + ')';
    const preview = new URL('/p?r=' + receipt, CHECKER_URL).href;
    for (const [name, value] of [['Markdown', markdown], ['Preview link', preview]] as const) {
      const row = add(fold, 'div');
      const label = add(row, 'label', name);
      const field = add(label, 'input');
      field.readOnly = true;
      field.autocomplete = 'off';
      field.value = value;
      const copy = add(row, 'button', 'Copy', 'act');
      copy.setAttribute('aria-label', 'Copy ' + name);
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(value);
          copy.textContent = 'Copied';
        } catch {
          field.focus();
          field.select();
        }
      };
    }
  };
}

// Only use the fragment of a pasted link. Never navigate to the pasted address.
function receiptField(parent: HTMLElement, prefix = '') {
  add(parent, 'label', 'Receipt link', 'quiet').htmlFor = 'link';
  const field = add(parent, 'input');
  field.id = 'link';
  field.inputMode = 'url';
  field.autocomplete = 'off';
  field.autocapitalize = 'off';
  field.spellcheck = false;
  const open = () => {
    const text = field.value.trim();
    const receipt = text.slice(text.indexOf('#') + 1);
    if (receipt) location.hash = prefix + receipt;
  };
  // A paste opens the receipt at once. Typing waits for Enter, so one letter is never read as a receipt.
  field.oninput = event => { if ((event as InputEvent).inputType === 'insertFromPaste') open(); };
  field.onkeydown = event => { if (event.key === 'Enter') open(); };
}

function ask() {
  if (output.querySelector('#link')) return;
  output.replaceChildren();
  notes.replaceChildren();
  button.hidden = true;
  add(output, 'h1', 'Scan a printed receipt square, or paste a receipt link', 'ask');
  receiptField(output);
  const examples = add(output, 'div', '', 'examples');
  add(examples, 'a', 'See a recorded receipt', 'act act-main').href = '#' + SHOWCASE;
  add(examples, 'a', 'Same repair on three sites', 'act').href = '#' + RECORDED_SET;
}

async function start() {
  if (typeof WebAssembly === 'undefined') {
    output.textContent = 'This browser needs WebAssembly to check a receipt.';
    return;
  }
  // No receipt needs no checker, so the question is there at once.
  if (location.hash.length < 2) ask();
  const { check, hasKeys } = await load();
  const render = (changeNumber = false) => {
    privacy.textContent = location.hash.includes('~') ? 'Receipts stay on your device.' : 'The receipt stays on your device.';
    if (location.hash.length < 2) return ask();
    output.replaceChildren();
    notes.replaceChildren();
    try {
      // Keep empty entries so a broken receipt cannot silently disappear from a set.
      const receipts = location.hash.slice(1).split('~', maxSites + 1);
      if (receipts.length > maxSites) {
        button.hidden = true;
        add(output, 'h1', 'Up to ' + maxSites + ' receipts per set', 'ask');
        return;
      }
      const rows = receipts.map(receipt => readReceipt(check, receipt));
      if (rows.length > 1) {
        button.hidden = true;
        if (!hasKeys) add(notes, 'p', 'No public keys are available to check these receipts.');
        return showSet(rows);
      }
      const { record: original, fields } = rows[0]!;
      if (!hasKeys && original.word === 'NOT SIGNED BY US') {
        button.hidden = true;
        output.textContent = 'No public keys are available to check this receipt.';
        return;
      }
      const change = changeNumber ? changeOne(check, receipts[0]!, original) : undefined;
      show(change?.record ?? original, fields, receipts[0]!, change?.edit);
      if (!original.shown) button.hidden = true;
      button.onclick = () => render(!changeNumber);
    } catch {
      button.hidden = true;
      output.textContent = 'The checker could not run. Reload this page.';
    }
  };
  // Replace the old signature claim as soon as the new link is current.
  // Some browsers deliver both events for a single move through history.
  let current = location.hash;
  const navigate = () => {
    if (location.hash === current) return;
    current = location.hash;
    render();
  };
  window.addEventListener('popstate', navigate);
  window.addEventListener('hashchange', navigate);
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  render();
}

start().catch(() => {
  output.textContent = 'Could not load the WebAssembly checker or public keys. Reload this page.';
});
