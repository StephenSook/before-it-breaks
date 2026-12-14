import { changedLines } from '../ui/src/diff.ts';
import { offline } from './offline.ts';
import type { Finding, Reply } from './scan.ts';

declare const ENGINE_BYTES: number;
declare const SCAN_BYTES: number;

const source = document.querySelector('textarea')!;
const action = document.querySelector<HTMLButtonElement>('#sample')!;
const intro = document.getElementById('intro')!;
const findings = document.getElementById('findings')!;
const heading = findings.querySelector('h1')!;
const loading = document.getElementById('loading')!;
const calls = document.getElementById('calls')!;
const repair = document.getElementById('repair')!;
const again = document.getElementById('again')!;
const sampleLabel = action.textContent;
let worker: Worker | undefined;
let selected: string | undefined;

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', name = '') {
  const el = document.createElement(tag);
  el.className = name;
  el.textContent = text;
  parent.append(el);
  return el;
}

function show(title: string) {
  loading.hidden = true;
  findings.hidden = false;
  heading.textContent = title;
  heading.focus();
  window.scrollTo(0, 0);
}

function patch(diff: string) {
  for (const { path, line, gone, came } of changedLines(diff)) {
    const figure = add(repair, 'figure', '', 'change');
    add(figure, 'figcaption', path + ':' + line);
    const sides = add(figure, 'div', '', 'sides');
    for (const [name, lines] of [['Today', gone], ['Repaired', came]] as const) {
      const side = add(sides, 'div', '', 'frame side');
      add(side, 'p', name, 'side-name');
      add(side, 'pre', lines.join('\n'));
    }
  }
  const copy = add(repair, 'button', 'Copy patch', 'act act-main');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(diff);
      copy.textContent = 'Copied';
    } catch {
      if (!copy.isConnected) return;
      const field = add(repair, 'textarea');
      field.readOnly = true;
      field.setAttribute('aria-label', 'Patch to copy');
      field.value = diff;
      copy.textContent = 'Select patch';
      copy.onclick = () => field.select();
      field.focus();
      field.select();
    }
  };
}

function date(day: string | null) {
  if (!day) return 'No date given';
  return new Date(day).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
}

function select(row: HTMLElement, finding: Finding) {
  if (finding.id === null) return;
  selected = finding.id;
  for (const button of calls.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === row));
  repair.textContent = 'Reading the call...';
  worker!.postMessage({ id: finding.id });
}

function showList({ findings, issues, builtAt }: Extract<Reply, { kind: 'list' }>) {
  const count = findings.length;
  const title = count ? count + (count === 1 ? ' retiring call' : ' retiring calls')
    : issues.length ? 'Could not check' : 'No retiring call found';
  show(title);
  const choices = findings.filter(item => item.id !== null).length;
  for (const finding of findings) {
    const selectable = choices > 1 && finding.id !== null;
    const row = add(calls, selectable ? 'button' : 'div', '', 'frame address');
    if (selectable) row.onclick = () => select(row, finding);
    add(row, 'span', finding.location);
    add(row, 'code', finding.address);
    add(row, 'span', 'Atlassian: ' + date(finding.day));
    if (finding.notices.length) add(row, 'span', finding.notices.join(' / '), 'quiet');
    if (finding.id === null) add(row, 'strong', finding.why ?? '');
    else if (selected === undefined) select(row, finding);
    else row.setAttribute('aria-pressed', 'false');
  }
  for (const issue of issues) add(calls, 'p', issue, 'problem');
  add(calls, 'p', 'Catalogue read ' + date(builtAt), 'quiet');
}

function fail() {
  worker?.terminate();
  worker = undefined;
  repair.replaceChildren();
  show('Could not check');
  add(calls, 'p', 'The engine could not run. Check your connection and try again.');
}

function receive({ data }: MessageEvent<Reply>) {
  if (data.kind === 'failed') return fail();
  if (data.kind === 'list') return showList(data);
  if (data.id !== selected) return;
  repair.replaceChildren();
  if (data.result.kind === 'refused') add(repair, 'p', data.result.message, 'say');
  else patch(data.result.diff);
}

async function scan() {
  const text = source.value;
  intro.hidden = true;
  loading.hidden = false;
  loading.textContent = worker ? 'Reading code...' :
    'Loading engine (' + ENGINE_BYTES.toLocaleString('en-US') + ' bytes compressed) and reader with catalogue (' +
    SCAN_BYTES.toLocaleString('en-US') + ' bytes).';
  try {
    await offline;
    if (!worker) {
      worker = new Worker('/scan.js');
      worker.onmessage = receive;
      worker.onerror = fail;
    }
    worker.postMessage({ source: text.trim() ? text : '' });
  } catch {
    fail();
  }
}

action.onclick = scan;
source.oninput = event => {
  action.textContent = source.value.trim() ? 'Check my code' : sampleLabel;
  if ((event as InputEvent).inputType === 'insertFromPaste' && source.value.trim()) void scan();
};
again.onclick = () => {
  selected = undefined;
  worker?.postMessage({ clear: true });
  calls.replaceChildren();
  repair.replaceChildren();
  findings.hidden = true;
  intro.hidden = false;
  source.value = '';
  action.textContent = sampleLabel;
  action.focus();
  window.scrollTo(0, 0);
};
