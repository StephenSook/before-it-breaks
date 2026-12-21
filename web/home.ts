import { changedLines, confluenceNotice } from '../ui/src/diff.ts';
import { MOVED, UNTRACED } from '../ui/src/words.ts';
import { offline } from './offline.ts';
// The recorded check under the question. It checks its receipt by itself.
import './proof.ts';
import type { Finding, Reply } from './scan.ts';
import { longDay, noticeDay } from './verify.ts';
import { wayIn } from './way-in.ts';

declare const ENGINE_BYTES: number;
declare const SCAN_BYTES: number;
declare const BACKLOG_STOP: string | null;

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
/** The person has asked for a check. Before that, a failure of the early download stays quiet. */
let asked = false;
/** The engine is here and open in the worker. */
let open = false;
/** While the way in runs, it is told what is here. */
let tell: ((name: string, share: number) => void) | undefined;

// The live check is independent of the recorded receipt. Never infer a switch from the date.
async function showOldCall() {
  if (!navigator.onLine) return;
  try {
    const response = await fetch('/old-call', { mode: 'same-origin', credentials: 'omit', redirect: 'error' });
    if (!response.ok) return;
    const { state, status, checkedAt } = await response.json();
    const stop = BACKLOG_STOP ? ' The planned stop date is ' + noticeDay(BACKLOG_STOP) + '.' : '';
    const words = state === 'still-there' && status === 401 ? 'The Jira site asked for a login (401).' + stop
      : state === 'gone' && status === 410 ? 'The old call is gone on this Jira site (410).' : '';
    if (!words || typeof checkedAt !== 'string') return;
    const when = new Date(checkedAt);
    const day = when.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
    document.getElementById('old-call')!.textContent = `Checked ${day}, ${when.toISOString().slice(11, 16)} UTC. ${words}`;
  } catch {
    // Leave the line empty offline or when the check is unavailable.
  }
}
window.addEventListener('load', showOldCall);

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

function patch(diff: string, notice: string | null) {
  if (notice !== null) add(repair, 'p', notice);
  for (const { path, line, gone, came } of changedLines(diff)) {
    const figure = add(repair, 'figure', '', 'change');
    add(figure, 'figcaption', path + ':' + line);
    const sides = add(figure, 'div', '', 'sides');
    if (!gone.length) figure.dataset.shape = 'added';
    if (!came.length) figure.dataset.shape = 'removed';
    for (const [name, lines] of [[came.length ? 'Today' : 'Removed', gone], [gone.length ? 'Repaired' : 'Added', came]] as const) {
      if (!lines.length) continue;
      const side = add(sides, 'div', '', 'frame side');
      add(side, 'p', name, 'side-name');
      add(side, 'pre', lines.join('\n'));
    }
  }
  const actions = add(repair, 'div', '', 'patch-actions');
  if (notice === null) {
    const install = document.querySelector<HTMLAnchorElement>('.ways a.act-main')!;
    const prove = actions.appendChild(install.cloneNode(false));
    prove.textContent = 'Prove it on your Jira';
  }
  const copy = add(actions, 'button', 'Copy patch', 'act');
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

const dateSources = {
  changelog: "Atlassian's changelog",
  spec: 'Their API description',
  header: 'The reply header',
};

function select(row: HTMLElement, finding: Finding) {
  if (finding.id === null) return;
  selected = finding.id;
  for (const button of calls.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === row));
  repair.textContent = 'Reading the call...';
  worker!.postMessage({ id: finding.id });
}

function showList({ findings, untraced, more, issues, builtAt }: Extract<Reply, { kind: 'list' }>) {
  const retiring = findings.filter(item => item.group === 'retiring');
  const paging = findings.filter(item => item.group === 'paging');
  const moved = findings.filter(item => item.group === 'moved');
  const count = retiring.length;
  const title = count ? count + (count === 1 ? ' retiring call' : ' retiring calls')
    : paging.length ? MOVED.paging : moved.length ? MOVED.title
    : untraced.length ? UNTRACED.title : issues.length ? 'Could not check' : 'No retiring call found';
  show(title);
  const choices = findings.filter(item => item.id !== null).length;
  for (const finding of [...retiring, ...paging, ...moved]) {
    const selectable = choices > 1 && finding.id !== null;
    const row = add(calls, selectable ? 'button' : 'div', '', 'frame address');
    if (selectable) row.onclick = () => select(row, finding);
    add(row, 'span', finding.location);
    add(row, 'code', finding.address);
    if (finding.group === 'retiring') add(row, 'span', finding.day ? 'Plan for ' + longDay(finding.day) : 'No date given');
    else if (findings.length > 1) add(row, 'span', finding.group === 'paging' ? MOVED.paging : MOVED.title);
    for (const { source, date } of finding.notices) {
      add(row, 'span', dateSources[source] + ': ' + noticeDay(date), 'quiet');
    }
    if (finding.id === null) add(row, 'strong', finding.why ?? '');
    else if (selected === undefined) select(row, finding);
    else row.setAttribute('aria-pressed', 'false');
  }
  if (untraced.length) {
    const group = add(calls, 'section');
    add(group, 'p', UNTRACED.why[untraced.length + more === 1 ? 0 : 1]);
    for (const { file, line, path, options } of untraced) {
      const row = add(group, 'div', '', 'frame address');
      add(row, 'span', file + ':' + line);
      add(row, 'code', path);
      for (const { method, date, choices } of options) {
        add(row, 'span', method + ' ' + (date ? noticeDay(date) : UNTRACED.noDate));
        for (const next of choices) add(row, 'code', 'New address ' + next);
      }
    }
    if (more) add(group, 'p', UNTRACED.more(more));
  }
  for (const issue of issues) add(calls, 'p', issue, 'problem');
  add(calls, 'p', "This page's copy of Atlassian's dates was read on " + longDay(builtAt) + '.', 'quiet');
}

function drop() {
  worker?.terminate();
  worker = undefined;
  open = false;
}

function fail() {
  drop();
  repair.replaceChildren();
  show('Could not check');
  add(calls, 'p', 'The engine could not run. Check your connection and try again.');
}

function receive({ data }: MessageEvent<Reply>) {
  if (data.kind === 'engine') {
    open = data.open;
    tell?.('here', 1);
    if (open) tell?.('open', 1);
    return;
  }
  if (data.kind === 'failed') return fail();
  if (data.kind === 'list') return showList(data);
  if (data.id !== selected) return;
  repair.replaceChildren();
  if (data.result.kind === 'refused') add(repair, 'p', data.result.message, 'say');
  else patch(data.result.diff, confluenceNotice(data.result));
}

function start() {
  worker = new Worker('/scan.js');
  worker.onmessage = receive;
  worker.onerror = () => (asked ? fail() : drop());
  return worker;
}

async function scan() {
  const text = source.value;
  asked = true;
  intro.hidden = true;
  loading.hidden = false;
  loading.textContent = open ? 'Reading code...' :
    'Loading engine (' + ENGINE_BYTES.toLocaleString('en-US') + ' bytes compressed) and reader with catalogue (' +
    SCAN_BYTES.toLocaleString('en-US') + ' bytes).';
  try {
    await offline;
    (worker ?? start()).postMessage({ source: text.trim() ? text : '' });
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

// The way in, once in a session. Its bar counts real things: our typefaces are here, the engine file is here, the
// engine is open. The engine is loaded now, so that the first check does not wait. A person who has asked their
// browser to save data gets no early download.
const cover = document.getElementById('way-in');
const root = document.documentElement;
if (cover && root.dataset.wayIn) {
  const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  root.dataset.wayIn = 'run';
  tell = wayIn(cover, saving ? { fonts: 1 } : { fonts: 15, here: 70, open: 15 }, () => {
    tell = undefined;
    delete root.dataset.wayIn;
    // The way in is over, or the person asked to go on: the page is drawn with whatever typeface is here.
    delete root.dataset.fonts;
  });
  const told = tell;
  void Promise.all([document.fonts.load('800 1em Archivo'), document.fonts.load('450 1em "Geist Mono"')])
    .then(() => told('fonts', 1), () => {});
  if (!saving) void offline.then(() => {
    if (!worker) start().postMessage({ warm: true });
  });
}
