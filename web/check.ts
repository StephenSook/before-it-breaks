import type { Check } from '../packages/contracts/src/index.ts';
import { offline } from './offline.ts';

type Report = Check & { message?: string };
interface Checker {
  memory: WebAssembly.Memory;
  bib_alloc(size: number): number;
  bib_free(ptr: number, size: number): void;
  check(ptr: number, size: number): bigint;
}

// Only these two fixed resources are fetched. Read the fragment after both arrive.
async function load() {
  await offline;
  const options = { credentials: 'omit', redirect: 'error', mode: 'same-origin' } as const;
  const [wasm, list] = await Promise.all([fetch('/check.wasm', options), fetch('/keys.json', { ...options, cache: 'no-store' })]);
  if (!wasm.ok || !list.ok) throw Error();
  const keys = await list.json();
  const { instance } = await WebAssembly.instantiate(await wasm.arrayBuffer());
  const rust = instance.exports as unknown as Checker;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const check = (receipt: string, changeNumber: boolean): Report => {
    const input = new TextEncoder().encode(JSON.stringify({ receipt, keys, now: Date.now(), changeNumber }));
    const ptr = rust.bib_alloc(input.byteLength);
    try {
      new Uint8Array(rust.memory.buffer, ptr, input.byteLength).set(input);
      const result = BigInt.asUintN(64, rust.check(ptr, input.byteLength));
      const start = Number(result >> 32n);
      const length = Number(result & 0xffffffffn);
      try {
        return JSON.parse(decoder.decode(new Uint8Array(rust.memory.buffer, start, length)));
      } finally {
        rust.bib_free(start, length);
      }
    } finally {
      rust.bib_free(ptr, input.byteLength);
    }
  };
  return { check, hasKeys: Object.keys(keys).length > 0 };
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

// Only read the name after Rust verified the signature and accepted the record.
// In version 1 the two flag bytes follow the key name. Text lengths count bytes.
function appName(receipt: string) {
  const bytes = Uint8Array.from(atob(receipt.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  const offset = 2 + bytes[1]! + 2;
  if (bytes[0] !== 1) throw Error();
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 1, offset + 1 + bytes[offset]!));
}

function plot(parent: HTMLElement, value: number | null, top: number) {
  const frame = add(parent, 'div', '', 'frame field');
  frame.setAttribute('aria-hidden', 'true');
  const canvas = add(frame, 'canvas');
  // A bar made of squares. The three bars always share a scale.
  const width = canvas.width = 320;
  const height = canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  const style = getComputedStyle(frame);
  const end = value ? Math.max(1, Math.round(width / 4 * value / top)) : 0;
  for (let x = 0; x < width / 4; x++) {
    ctx.fillStyle = x < end ? style.color : style.getPropertyValue('--dim');
    for (let y = 0; y < height; y += 4) ctx.fillRect(4 * x, y, 2, 2);
  }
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
  const day = new Date(madeAt).toISOString().slice(0, 10);
  add(row, 'time', day + ' UTC').dateTime = day;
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
    if (field === edit) add(figure, 'span', 'Changed');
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

async function start() {
  if (typeof WebAssembly === 'undefined') {
    output.textContent = 'This browser needs WebAssembly to check a receipt.';
    return;
  }
  const { check, hasKeys } = await load();
  const render = (changeNumber = false) => {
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
