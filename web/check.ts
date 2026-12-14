import type { Check } from '../packages/contracts/src/index.ts';

type Report = Check & { message?: string };
interface Checker {
  memory: WebAssembly.Memory;
  bib_alloc(size: number): number;
  bib_free(ptr: number, size: number): void;
  check(ptr: number, size: number): bigint;
}

// Only these two fixed resources are fetched. Read the fragment after both arrive.
async function load() {
  const options = { credentials: 'omit', redirect: 'error', mode: 'same-origin' } as const;
  const [wasm, list] = await Promise.all([fetch('/check.wasm', options), fetch('/keys.json', options)]);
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
function add<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  output.append(element);
  return element;
}

function show(record: Report) {
  const { word, message, madeAt, agedDays, shown, scope, cautions } = record;
  add('h1', word).id = 'word';
  if (message) add('p', message);
  if (madeAt === undefined || !shown) return;
  if (scope === 'call') add('p', 'One call only.');
  if (cautions.includes('asked-as-you-not-as-the-app')) {
    add('p', 'Asked as you: ' + word);
    add('p', 'Asked as the app: NOT PROVEN');
  }
  const day = new Date(madeAt).toISOString().slice(0, 10);
  const age = agedDays === 0 ? 'under a day old' : agedDays + (agedDays === 1 ? ' day old' : ' days old');
  add('time', day + ' UTC, ' + age).dateTime = day;
  const approximate = cautions.includes('count-is-approximate');
  const number = (label: string, value: number | null) => {
    if (value !== null) add('p', label + ': ' + value.toLocaleString('en-US'));
  };
  number('Before', shown.old);
  number(approximate ? 'After (approximate)' : 'After', shown.new);
  if (approximate && shown.new === null) add('p', 'The count is approximate.');
  number('Counted one by one', shown.counted);
  add('p', 'Unchanged since our app signed it. This does not prove the answer was right.');
}

async function start() {
  if (typeof WebAssembly === 'undefined') {
    output.textContent = 'This browser needs WebAssembly to check a receipt.';
    return;
  }
  const { check, hasKeys } = await load();
  const render = (changeNumber = false) => {
    output.replaceChildren();
    try {
      // A 400-byte receipt takes at most 534 characters without padding.
      const hash = location.hash;
      const record = check(hash.length > 535 ? '' : hash.slice(1), changeNumber);
      if (!record?.word) throw Error();
      if (!hasKeys && record.word === 'NOT SIGNED BY US') {
        output.textContent = 'No public keys are available to check this receipt.';
        return;
      }
      show(record);
      if (changeNumber) {
        add('p', 'You changed one number in a copy.');
        add('button', 'Show original').onclick = () => render();
      } else if (record.shown && Object.values(record.shown).some(n => n !== null)) {
        add('button', 'Change one number').onclick = () => render(true);
      }
    } catch {
      output.textContent = 'The checker could not run. Reload this page.';
    }
  };
  window.addEventListener('hashchange', () => render());
  render();
}

start().catch(() => {
  output.textContent = 'Could not load the WebAssembly checker or public keys. Reload this page.';
});
