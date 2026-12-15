import { offline } from './offline.ts';
import { RECORDED } from './recorded.ts';
import { appName, checker, longDay, type Report } from './verify.ts';

// Only these two fixed resources are fetched. Read the fragment after both arrive.
async function load() {
  await offline;
  const options = { credentials: 'omit', redirect: 'error', mode: 'same-origin' } as const;
  const [wasm, list] = await Promise.all([fetch('/check.wasm', options), fetch('/keys.json', { ...options, cache: 'no-store' })]);
  if (!wasm.ok || !list.ok) throw Error();
  const keys = await list.json();
  const { instance } = await WebAssembly.instantiate(await wasm.arrayBuffer());
  return { check: checker(instance, keys), hasKeys: Object.keys(keys).length > 0 };
}

const output = document.querySelector<HTMLElement>('#result')!;
const notes = document.querySelector<HTMLElement>('#notes')!;
const button = document.querySelector('button')!;
const labels = { old: 'App today', new: 'Repaired', counted: 'Counted one by one' };
type Field = keyof typeof labels;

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
  // One scale across the three bars. Keep one square visible for any positive count.
  const bar = add(frame, 'div', '', 'squares');
  bar.style.setProperty('--filled', value ? 'max(2px, ' + (value / top * 100) + '%)' : '0%');
}

function show(record: Report, receipt: string, edit?: Field) {
  const { word, message, madeAt, agedDays, shown, scope, cautions } = record;
  const title = add(output, 'h1', word, 'mark');
  title.id = 'word';
  title.dataset.word = word;
  if (message) add(output, 'p', message, 'lead');
  if (madeAt === undefined || !shown) {
    if (word === 'NOT SIGNED BY US') add(output, 'p', 'We do not know the key that signed this receipt.');
    if (word === 'CHANGED AFTER SIGNING') add(output, 'p', 'The signature does not match this receipt.');
    return;
  }
  const row = add(output, 'div', '', 'byline');
  add(row, 'bdi', appName(receipt) || 'Unnamed app');
  add(row, 'time', longDay(madeAt)).dateTime = new Date(madeAt).toISOString().slice(0, 10);
  const board = add(output, 'div', '', 'counts');
  const top = Math.max(...Object.values(shown).map(n => n ?? 0));
  for (const field of Object.keys(labels) as Field[]) {
    const figure = add(board, 'figure');
    const value = shown[field];
    const wrong = edit === field || (word === 'DIFFERENT ANSWER' && field === 'new');
    figure.classList.toggle('wrong', wrong);
    figure.classList.toggle('absent', value === null);
    if (field === edit) figure.dataset.edited = '';
    add(figure, 'figcaption', labels[field]);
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
  add(notes, 'p', scope === 'call'
    ? 'We checked one Jira call. Your code was not run.'
    : 'We compared what the original code and the repair returned for one input, person and time.');
  if (cautions.includes('asked-as-you-not-as-the-app')) {
    add(notes, 'p', 'Asked as you: ' + word);
    add(notes, 'p', 'Asked as the app: NOT PROVEN');
  }
  if (cautions.includes('count-is-approximate')) add(notes, 'p', 'Atlassian calls the repaired count approximate.');
  add(notes, 'p', 'Signed by our app. It shows this receipt was not changed. It does not prove our app is right.');
  add(notes, 'p', agedDays === 0 ? 'Under a day old.' : agedDays + (agedDays === 1 ? ' day old.' : ' days old.'));
}

/**
 * The page was opened without a receipt. Nothing was checked, so it shows no result. It asks for a receipt and offers
 * the recorded one. A link that is pasted here is read here: only the part after the # is used, and it goes after the
 * # of this page, which the browser does not send.
 */
function ask() {
  if (document.getElementById('link')) return;
  output.replaceChildren();
  notes.replaceChildren();
  button.hidden = true;
  add(output, 'h1', 'Scan a square or paste a link', 'ask');
  add(output, 'label', 'Receipt link', 'quiet').htmlFor = 'link';
  const field = add(output, 'input');
  field.id = 'link';
  field.inputMode = 'url';
  field.autocomplete = 'off';
  field.autocapitalize = 'off';
  field.spellcheck = false;
  const open = () => {
    const text = field.value.trim();
    const receipt = text.slice(text.indexOf('#') + 1);
    if (receipt) location.hash = receipt;
  };
  // A paste opens the receipt at once. Typing waits for Enter, so one letter is never read as a receipt.
  field.oninput = event => { if ((event as InputEvent).inputType === 'insertFromPaste') open(); };
  field.onkeydown = event => { if (event.key === 'Enter') open(); };
  add(output, 'a', 'See a recorded receipt', 'act act-main').href = '#' + RECORDED;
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
    if (location.hash.length < 2) return ask();
    output.replaceChildren();
    notes.replaceChildren();
    try {
      const hash = location.hash;
      const receipt = hash.length > 535 ? '' : hash.slice(1);
      const original = check(receipt, false);
      if (!original?.word) throw Error();
      if (!hasKeys && original.word === 'NOT SIGNED BY US') {
        button.hidden = true;
        output.textContent = 'No public keys are available to check this receipt.';
        return;
      }
      const shown = original.shown;
      const edit = shown && (['new', 'old', 'counted'] as const).find(key => shown[key] !== null);
      if (changeNumber && edit && shown) {
        // Rust edits and rechecks a copy. It intentionally returns no data on a bad signature.
        // Show that edit only over the verified original, never over an incoming bad receipt.
        const changed = check(receipt, true);
        if (changed.word !== 'CHANGED AFTER SIGNING') throw Error();
        const n = shown[edit]!;
        shown[edit] = n === 0 ? 1 : n - 1;
        show({ ...original, word: changed.word }, receipt, edit);
      } else {
        show(original, receipt);
        if (!shown) button.hidden = true;
      }
      button.onclick = () => render(!changeNumber);
    } catch {
      button.hidden = true;
      output.textContent = 'The checker could not run. Reload this page.';
    }
  };
  window.addEventListener('hashchange', () => render());
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  render();
}

start().catch(() => {
  output.textContent = 'Could not load the WebAssembly checker or public keys. Reload this page.';
});
