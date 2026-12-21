import type { ReactElement, ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { checkShipped, closeWork } from '../src/deliver/close.ts';
import { panelOf, type PanelView } from '../src/deliver/panel.ts';
import { approveWork, proposeWork, saveRevision, type Delivery } from '../src/deliver/work-item.ts';
import { check, close, load, type Calls, type Screen } from '../src/panel/flow.ts';
import { Panel, type Props } from '../src/panel/Panel.tsx';
import { InputError } from '../src/input/index.ts';
import { Plain } from '../src/plain.ts';
import { BEN, prove, rust, sample, shape } from './help/app.ts';
import { authenticationError } from './help/jira.ts';
import { desk, key } from './deliver-help.ts';

// UI Kit only loads inside Jira. Here each of its parts is its own name, so a test can read what the panel would draw.
const PARTS = ['Code', 'ErrorMessage', 'Inline', 'Label', 'Link', 'LoadingButton', 'Lozenge', 'Spinner', 'Stack', 'Text', 'Textfield', 'User'];
vi.mock('@forge/react', () => Object.fromEntries(['Code', 'ErrorMessage', 'Inline', 'Label', 'Link', 'LoadingButton', 'Lozenge', 'Spinner', 'Stack', 'Text', 'Textfield', 'User'].map(name => [name, name])));
vi.setConfig({ testTimeout: 90_000 });

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const isElement = (node: unknown): node is Element => typeof node === 'object' && node !== null && 'props' in node && 'type' in node;

/** Every part that the panel draws, in order, with our own parts opened up. */
function parts(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(parts);
  if (!isElement(node)) return [];
  if (typeof node.type === 'function') return parts((node.type as (props: unknown) => ReactNode)(node.props));
  expect(PARTS).toContain(node.type);
  return [node, ...parts(node.props.children)];
}

const words = (node: ReactNode): string => (Array.isArray(node) ? node.map(words).join('') : isElement(node)
  ? node.type === 'Code' ? '`' + words(node.props.children) + '`'
    : node.type === 'Link' ? '[' + words(node.props.children) + '](' + String(node.props.href) + ')' : words(node.props.children)
  : typeof node === 'string' || typeof node === 'number' ? String(node) : '');

/** The panel as lines of words, top to bottom. */
function drawn(node: ReactNode): string[] {
  return parts(node).flatMap(({ type, props }) => {
    switch (type) {
      case 'Text': return [words(props.children)];
      case 'Lozenge': return ['<' + String(props.appearance) + '> ' + words(props.children)];
      case 'User': return ['@' + String(props.accountId)];
      case 'Label': return ['label ' + String(props.labelFor) + ': ' + words(props.children)];
      case 'Textfield': return ['field ' + String(props.id) + ': ' + String(props.value) + (props.isDisabled ? ' (off)' : '')];
      case 'LoadingButton': return ['button: ' + words(props.children) + (props.isLoading ? ' (busy)' : '')];
      case 'ErrorMessage': return ['error: ' + words(props.children)];
      case 'Spinner': return ['spinner: ' + String(props.label)];
      default: return [];
    }
  });
}

const quiet = { typed: '', busy: false, onType: () => {}, onCheck: () => {}, onClose: () => {} };
const draw = (screen: Screen, more: Partial<Props> = {}) => drawn(Panel({ ...quiet, ...more, screen }));
const show = (view: PanelView, more: Partial<Props> = {}) => draw({ at: 'view', view }, more);

/** Our own words on a screen: no day, no number, no file, no commit and no address. */
const ownWords = (lines: string[]) => lines.join(' ').replace(/`[^`]*`|\]\([^)]*\)|@\S+|field \S+: \S*|label \S+:|<\w+>|button:|error:|\d+ \w{3} \d{4} UTC/g, ' ')
  .split(/[^A-Za-z']+/).filter(Boolean);

const day = Date.UTC(2026, 11, 14, 12);
const page = '/jira/apps/app-1/env-1';
const receipt = 'https://beforeitbreaks.vercel.app/r#abc';
const full: Extract<PanelView, { is: 'ours' }> = {
  is: 'ours', key, gone: false, file: 'src/backlog.js', line: 5, ends: '2027-01-30', approvedAt: day, approvedBy: 'anna', page,
  result: { result: 'SAME', at: day, shown: { old: 101, new: 101, counted: 101 }, receipt },
  next: { step: 'check', say: 'Run a new check. Enter the commit you shipped.', openId: '0'.repeat(36) },
};
const facts = ['`src/backlog.js:5`', 'The old call ends on 30 Jan 2027 UTC.', '@anna', 'Approved 14 Dec 2026 UTC'];

it('draws an open item with its result first and one next step last', () => {
  expect(show(full)).toEqual([
    '<success> Same answer', '14 Dec 2026 UTC', 'Before 101, after 101, counted 101.', '[Receipt](' + receipt + ')',
    ...facts,
    'Run a new check. Enter the commit you shipped.', '[Open Before It Breaks](' + page + ')',
    'label shipped-commit: Commit that shipped', 'field shipped-commit: ',
    'button: Check the commit',
  ]);
});

it('groups large counts and keeps zero distinct from a missing number', () => {
  const shown = { old: 4641, new: 0, counted: 1234567 };
  expect(show({ ...full, result: { ...full.result!, shown } })[2]).toBe('Before 4,641, after 0, counted 1,234,567.');
});

it('keeps the approver and day together in one row', () => {
  const panel = parts(Panel({ ...quiet, screen: { at: 'view', view: full } }));
  const row = panel.find(p => p.type === 'Inline' && parts(p.props.children).some(c => c.type === 'User'));
  expect(row?.props.shouldWrap).toBe(false);
  expect(drawn(row)).toEqual(['@anna', 'Approved 14 Dec 2026 UTC']);
});

it('draws the other results, a missing number and a missing receipt without making anything up', () => {
  const result = { ...full.result!, receipt: null };
  expect(show({ ...full, result: { ...result, result: 'DIFFERENT', shown: { old: 101, new: 100, counted: null } } }).slice(0, 4)).toEqual([
    '<removed> Different answer', '14 Dec 2026 UTC', 'Before 101, after 100, not counted.', 'No receipt.',
  ]);
  expect(show({ ...full, result: { ...result, result: 'NOT PROVEN', shown: { old: null, new: null, counted: null } } }).slice(0, 3)).toEqual([
    '<moved> Not proven', '14 Dec 2026 UTC', 'No receipt.',
  ]);
  expect(show({ ...full, result: { ...result, shown: { old: 101, new: null, counted: null } } })[2]).toBe('Before 101, after missing, not counted.');
  expect(show({ ...full, ends: null, line: null }).slice(4, 6)).toEqual(['`src/backlog.js`', 'Jira has not given an end date for the old call yet.']);
});

it('draws an item whose check is gone, and one that never had a check, without a result', () => {
  const next = { step: 'none', say: 'Run a check of this call on the page first' } as const;
  expect(show({ ...full, result: null, gone: true, line: null, next })).toEqual([
    'We can no longer open the check of this item.',
    '`src/backlog.js`', ...facts.slice(1),
    next.say, '[Open Before It Breaks](' + page + ')',
  ]);
  expect(show({ ...full, result: null, gone: false, line: null, next }).slice(0, 2)).toEqual(['<moved> Not proven', 'No finished check came with this item.']);
});

it('draws a checked item with its commit and nothing to press', () => {
  const lines = show({ ...full, next: { step: 'checked', say: 'Checked before closing.', commit: 'a'.repeat(40) } });
  expect(lines.slice(-1)).toEqual(['Checked before closing. Commit `aaaaaaaaaaaa`']);
  expect(lines.join('\n')).not.toMatch(/button|field/);
});

const fromAgent: PanelView = {
  ...full, result: null, line: null, file: 'main.js', agent: { proposedBy: 'Before It Breaks MCP (client name unknown)', read: 'issues, total' },
  next: { step: 'none', say: "Close it in Jira yourself. We can't check this one." },
};

it('draws an item from an agent with the agent, what it said it read, and no result', () => {
  const lines = show(fromAgent);
  expect(lines).toEqual([
    '<moved> Not proven', 'No finished check came with this item.',
    '`main.js`', 'The old call ends on 30 Jan 2027 UTC.',
    'Proposed through Before It Breaks MCP (client name unknown). Reported reads: issues, total.',
    '@anna', 'Approved 14 Dec 2026 UTC',
    "Close it in Jira yourself. We can't check this one.", '[Open Before It Breaks](' + page + ')',
  ]);
});

it('draws one line for everything that is not ours to show, and never nothing', () => {
  expect(show({ is: 'not-ours', say: 'Before It Breaks has not checked this item.', page })).toEqual([
    'Before It Breaks has not checked this item.', '[Open Before It Breaks](' + page + ')',
  ]);
  expect(show({ is: 'not-ours', say: 'Before It Breaks has not checked this item.', page: null })).toEqual(['Before It Breaks has not checked this item.']);
  expect(show({ is: 'line', say: 'Only the person.' })).toEqual(['Only the person.']);
  expect(show({ is: 'no-answer', say: 'Jira is busy. Try again in a minute.' })).toEqual(['Jira is busy. Try again in a minute.']);
  expect(draw({ at: 'loading' })).toEqual(['spinner: Loading the check']);
  expect(draw({ at: 'failed', say: 'We got no answer. Reload the work item.' })).toEqual(['We got no answer. Reload the work item.']);
});

it('draws the close offer in place of the fields, and a refusal under them', () => {
  const closing = { closeId: 'c'.repeat(36), preview: 'Close ' + key + ' for commit ' + 'a'.repeat(40) + '?' };
  const onClose = vi.fn();
  const offered = Panel({ ...quiet, onClose, screen: { at: 'view', view: full, closing } });
  expect(drawn(offered).slice(-2)).toEqual([closing.preview, 'button: Close this item']);
  expect(drawn(offered).join('\n')).not.toContain('field');
  (parts(offered).find(part => part.type === 'LoadingButton')!.props.onClick as () => void)();
  expect(onClose).toHaveBeenCalledWith(closing.closeId);
  expect(show(full, { busy: true, typed: 'abc' }).slice(-3)).toEqual([
    'label shipped-commit: Commit that shipped', 'field shipped-commit: abc (off)', 'button: Check the commit (busy)',
  ]);
  expect(draw({ at: 'view', view: full, wrong: 'Enter the full commit you shipped.' }).slice(-2)).toEqual(['error: Enter the full commit you shipped.', 'button: Check the commit']);
  expect(draw({ at: 'view', view: { ...full, next: { step: 'checked', say: 'Checked before closing.', commit: 'a'.repeat(40) } }, said: 'Saved as approved.' }).slice(-2))
    .toEqual(['Saved as approved.', 'Checked before closing. Commit `aaaaaaaaaaaa`']);
});

it('offers the merge commit until the person changes or clears it', () => {
  const mergeCommit = 'a'.repeat(40);
  const view: PanelView = { ...full, next: { step: 'check', say: 'Enter a commit.', openId: 'abc', mergeCommit } };
  for (const typed of [undefined, '', 'b'.repeat(40)]) {
    const onCheck = vi.fn();
    const panel = Panel({ ...quiet, typed, onCheck, screen: { at: 'view', view } });
    const lines = drawn(panel);
    expect(lines).toContain('field shipped-commit: ' + (typed ?? mergeCommit));
    expect(lines.some(line => line.includes('merge commit'))).toBe(typed === undefined);
    (parts(panel).find(part => part.type === 'LoadingButton')!.props.onClick as () => void)();
    expect(onCheck).toHaveBeenCalledWith(typed ?? mergeCommit);
  }
});

it('hands what is typed and pressed to its owner and keeps no state', () => {
  const onType = vi.fn();
  const onCheck = vi.fn();
  const panel = parts(Panel({ ...quiet, typed: 'a', onType, onCheck, screen: { at: 'view', view: full } }));
  const fields = panel.filter(part => part.type === 'Textfield');
  expect(fields).toHaveLength(1);
  (fields[0]!.props.onChange as (event: unknown) => void)({ target: { value: 'a1' } });
  expect(onType.mock.calls).toEqual([['a1']]);
  (panel.find(part => part.type === 'LoadingButton')!.props.onClick as () => void)();
  expect(onCheck).toHaveBeenCalledOnce();
});

it('uses at most 40 of our own words on any screen', () => {
  const screens = [
    show(full),
    show({ ...full, result: null, gone: true, line: null, next: { step: 'none', say: 'Not checked since it was closed.' } }),
    // The name of the agent and what it reported are its words, not ours.
    show(fromAgent).map(line => line.replace('Before It Breaks MCP (client name unknown)', '').replace('issues, total', '')),
    show({ is: 'not-ours', say: 'Before It Breaks has not checked this item.', page }),
  ];
  expect(ownWords(['Before 101, after 101. [Receipt](https://x.y/r#abc) `src/a.js:5` on 14 Dec 2026 UTC'])).toEqual(['Before', 'after', 'Receipt', 'on']);
  for (const lines of screens) expect(ownWords(lines).length).toBeLessThanOrEqual(40);
  expect(screens.map(lines => ownWords(lines).length)).toEqual([31, 26, 33, 12]);
});

/** The panel's steps against the real backend: our note of the item, the pretend Jira and real checks. */
async function live() {
  const d = await desk();
  const { tools, env, input, owner } = d;
  const proveAgain = async () => (await prove(tools, { files: sample, args: ['1'] })).proofId;
  const first = await proveAgain();
  const scanId = (await tools.store.openProof(owner, first))!.scanId;
  await saveRevision(env, scanId, { kind: 'commit', name: 'b'.repeat(40), url: 'https://github.com/example/sample' });
  const { proposalId } = await proposeWork(env, { ...input, scanId, proofId: first });
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const repair = rust.repair(sample, input.callId, 'cheap');
  if (repair.kind !== 'patched') throw new Error('No repair');
  env.repo = async () => ({ commit: 'a'.repeat(40), label: 'test', files: repair.files, skipped: [], found: repair.files.length });
  const callsOf = (as: Delivery): Calls => ({
    panel: sent => panelOf(as, sent, { key, page }),
    checkShipped: sent => checkShipped(as, sent),
    closeWork: sent => closeWork(as, sent),
  });
  return { ...d, proveAgain, calls: callsOf(env), callsOf };
}

it('omits the end date line on a saved paging repair at the replacement address', async () => {
  const { env, input } = await desk(shape('S14').files);
  const { proposalId } = await proposeWork(env, input);
  expect(await approveWork(env, { proposalId })).toMatchObject({ key });
  const view = await panelOf(env, {}, { key, page });
  expect(view).toMatchObject({ is: 'ours', moved: true, ends: null });
  expect(show(view).slice(2, 4)).toEqual(['`src/archive.ts`', '@anna']);
});

it('reports a missing commit even when the last check predates the open panel', async () => {
  const { calls, env, tools, proveAgain, posts } = await live();
  await proveAgain();
  tools.later(1);
  const view = await calls.panel({});
  const commit = '0'.repeat(40);
  const lookup = vi.fn().mockRejectedValue(new InputError('not-found'));
  env.repo = lookup;
  const missing = 'error: We could not find that commit. Check the commit ID and repository.';
  expect(draw(await check(calls, view, commit))).toContain(missing);
  expect(lookup).toHaveBeenCalledWith('https://github.com/example/sample', commit);
  await proveAgain();
  expect(draw(await check(calls, view, 'f'.repeat(40)))).toContain(missing);
  lookup.mockRejectedValue(new InputError('blocked'));
  expect(await check(calls, view, commit)).toMatchObject({ wrong: 'Our app does not have permission to read that host.' });
  expect(posts).toHaveLength(1);
});

it('goes from the open item to the checked one: typed commit, the exact offer, one close', async () => {
  const { calls, tools, proveAgain, mode } = await live();
  const opened = await load(calls);
  if (opened.at !== 'view' || opened.view.is !== 'ours') throw new Error('Expected our item');
  const { view } = opened;
  const commit = 'a'.repeat(40);
  const posts = () => tools.jira.log.filter(r => r.method === 'POST').length;
  const before = posts();
  expect(await check(calls, view, 'abc1234')).toMatchObject({ wrong: 'Enter the full commit you shipped.' });
  // The check that the item was made with is older than the shipped code, so it can't close the item.
  expect(await check(calls, view, commit)).toMatchObject({ wrong: 'Run a new check on the page first.' });
  await proveAgain();
  const offered = await check(calls, view, ' ' + commit.toUpperCase() + '\n');
  if (offered.at !== 'view' || !offered.closing) throw new Error('Expected an offer, got ' + JSON.stringify(offered));
  expect(offered.closing.preview).toBe('Close ' + key + ' for commit ' + commit + '?');
  expect(draw(offered).slice(-2)).toEqual([offered.closing.preview, 'button: Close this item']);
  expect(posts()).toBe(before);
  expect(mode.done).toBe(false);
  const closed = await close(calls, view, offered.closing.closeId);
  expect(posts()).toBe(before + 1);
  expect(closed).toMatchObject({ at: 'view', said: 'Saved as approved.', view: { next: { step: 'checked', say: 'Checked before closing.', commit } } });
  expect(draw(closed).slice(-2)).toEqual(['Saved as approved.', 'Checked before closing. Commit `aaaaaaaaaaaa`']);
  // A second press of the same close changes nothing more in Jira.
  await close(calls, view, offered.closing.closeId);
  expect(posts()).toBe(before + 1);
});

it('shows another person one line with no number, no name and nothing to press', async () => {
  const { callsOf, as, calls } = await live();
  const lines = draw(await load(callsOf(as(BEN))));
  expect(lines).toEqual(['Only the person who approved this item can see its check here. Ask them for the receipt.']);
  expect(lines.join(' ')).not.toMatch(/\d|anna|@/);
  expect(draw(await load(calls))[0]).toBe('<success> Same answer');
});

it('ends every failed call in a sentence', async () => {
  const { calls } = await live();
  const failing = (error: unknown): Calls => ({ ...calls, panel: async () => {
    throw error;
  } });
  expect(await load(failing(authenticationError()))).toEqual({ at: 'failed', say: 'Allow access to see the check of this item.' });
  expect(await load(failing(new TypeError("Cannot read properties of undefined (reading 'x')")))).toEqual({ at: 'failed', say: 'We got no answer. Reload the work item.' });
  expect(await load(failing(new Plain('Open the page on your Jira site.')))).toEqual({ at: 'failed', say: 'Open the page on your Jira site.' });
  const opened = await load(calls);
  if (opened.at !== 'view') throw new Error('Expected a view');
  const lost: Calls = { ...calls, closeWork: async () => {
    throw new Error('socket hang up');
  } };
  expect(await close(lost, opened.view, 'c'.repeat(36))).toEqual({ at: 'view', view: opened.view, wrong: 'We got no answer. Reload the work item.' });
  // A press on a screen that offers no check asks the backend nothing.
  const none = { is: 'line', say: 'x' } as const;
  expect(await check(failing(new Error('must not be asked')), none, 'a'.repeat(40))).toEqual({ at: 'view', view: none });
});
