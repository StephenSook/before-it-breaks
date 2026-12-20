import { randomUUID } from 'node:crypto';
import { ownerOf, type Person, type Tools } from '../proof/check.ts';
import { makeDescriber } from '../proof/describe.ts';
import { countOn, startCounting, walkOf } from '../proof/walk.ts';
import { PRACTICE, PRACTICE_FILTERED } from '../../../ui/src/words.ts';
import { wantsAccess } from './ask.ts';
import { projectBoardIds } from './boards.ts';
import { askPatiently, retryAfterMs } from './door.ts';
import { RESTRICTED, isRestricted } from './restricted.ts';
import { TITLES } from './practice-titles.ts';

// Practice items, for a Jira where no list is long enough to check anything. A person picks a space and presses once. We
// add 60 items with a label, wait until Jira counts them in every way, and take them away again with one more press.
// Every item belongs to the person who pressed. We remove only what we made and what nobody has touched since. The label
// is no proof of that: Jira's Clone copies it. So we go by the ids that Jira gave us when it made the items.

/** On every practice item, so that anybody can find them. Each setup has one more label of its own. */
export const LABEL = 'before-it-breaks-practice';
const SIZE = 10;
const PARTS = Array.from({ length: Math.ceil(TITLES.length / SIZE) }, (_, n) => n);
// Older setups saved the first 50 items together. They can still finish or be removed.
const slots = (batch: Batch): number[] => batch.small ? PARTS : [0, 1];
/** A list that is longer already needs no practice items, and waiting on it would cost too much. */
const MOST_THERE = 200;
/** After this we stop waiting by ourselves and say what is late. */
export const WAIT_MS = 120_000;
/** How long we wait for Jira's own counts. On a free Jira where items had just been removed it took 2 minutes and 20 seconds. */
export const COUNT_MS = 180_000;
const PAUSE_MS = 2_000;
/** Allow for an earlier invocation that lost its answer, including older 25 second steps. */
export const DIED_MS = 30_000;
/** How far Jira's clock and ours may be apart. */
const CLOCKS_MS = 60_000;
const MOST_SPACES = 5;
const BOARDS_PER_STEP = 30;
const AT_ONCE = 5;
// Forge ends a function at 25 seconds. On a new free Jira ten items took 4.8 seconds (14 December 2026). A step has room for
// a Jira that is more than three times as slow, and then time is left to save the answer.
const STEP_MS = 18_000;
const LIMIT_MS = 19_500;
/** What the reads before the first item may take. */
const BEFORE_MS = 1_500;

/** Bound the whole call, even when storage stalls. Only the worker holding a lock can release it. */
function bounded<Input, Result>(step: (tools: Tools, endsAt: number, person: Person, input: Input) => Promise<Result>) {
  return async (live: Tools, person: Person, input: Input): Promise<Result> => {
    const endsAt = live.clock() + STEP_MS;
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new Error('The practice step took too long.'));
      }, LIMIT_MS);
    });
    try {
      return await Promise.race([step(within(live, endsAt, () => expired), endsAt, person, input), limit]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** A late Jira reply must not start another request after the step has ended. */
function within(tools: Tools, endsAt: number, expired = () => false): Tools {
  return { ...tools, ask: async request => {
    if (expired()) throw new Error('The practice step took too long.');
    const left = endsAt - tools.clock();
    const late = { status: 408, headers: {}, body: '' };
    if (left <= 0) return late;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        tools.ask(request),
        new Promise<typeof late>(resolve => { timer = setTimeout(() => resolve(late), left); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  } };
}

const BACKLOG = '/rest/agile/1.0/board/{boardId}/backlog';
const USE_REPLACEMENT: readonly number[] = [401, 404, 410];
const countPath = (id: string) => `/rest/software/1.0/board/${encodeURIComponent(id)}/backlog/approximate-count`;

export interface Space {
  projectId: string;
  name: string;
  board: string;
  /** What the board's list holds before anything is added. */
  items: number;
}

/** The four ways to count the same list. Null means that this one was not asked yet, or gave no number. */
export interface Numbers {
  old: number | null;
  new: number | null;
  count: number | null;
  walk: number | null;
}

export interface PracticeStep {
  batchId: string;
  made: number;
  ready: boolean;
  /** What the board's list held before. We wait for this number and the items that were made on top. */
  before: number;
  seen: Numbers | null;
  /** One sentence when it can not go on by itself. The page then stops and asks the person. */
  stop?: string;
  pending?: boolean;
  retryMs?: number;
}

export interface Removed {
  batchId: string;
  removed: number;
  left: { key: string; why: string }[];
  /** True when one more press can take away some that are left. */
  again: boolean;
  stop?: string;
}

/** A setup that this person has started, so that a page that was closed can finish or remove it. */
export interface Mine {
  batchId: string;
  projectId: string;
  name: string;
  made: number;
  ready: boolean;
  /** True after a press on remove that could not take everything away. */
  closing: boolean;
}

type Json = Record<string, unknown>;

interface Item {
  id: string;
  key: string;
}

/** One setup of one person. It is written down before anything is made. */
interface Batch extends Space {
  small?: true;
  id: string;
  boardId: string;
  typeId: string;
  label: string;
  /** True when the items can be made with nobody on them. */
  bare: boolean;
  /** After the press that removes, nobody adds anything. */
  closing: boolean;
  cleanup?: { remaining: Item[]; kept: Left[] };
}

/** One of the calls that add items. `items` is missing while nobody knows what became of it. */
interface Part {
  n: number;
  askedAt: number;
  offset?: number;
  refused?: boolean;
  ms?: number;
  matches?: Item[];
  items?: Item[];
  /** Jira's answer never came, so we had to look for the items ourselves. There can be more than we found. */
  lost?: boolean;
}

/** An item as the search gives it. */
interface Labelled extends Item {
  fields: Json;
}

const BATCH = 'practice';
/** Everything else is named after its setup, so nothing of an old one can ever get into a new one. */
const waitName = (id: string): string => `practice-${id}-wait`;
const readyName = (id: string): string => `practice-${id}-ready`;
const partName = (id: string, n: number): string => `practice-${id}-part-${n}`;
/** With these answers Jira has made nothing. After any other one without ids, nobody can say. */
const REFUSED = [400, 401, 403, 404, 413, 429];

const NOT_THERE = 'We could not find these practice items. They may be gone already, or somebody else made them.';
const COUNTING = 'Jira is still counting. Try again in a minute.';
const BUSY = 'Jira is busy. Try again in a minute.';

const inside = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const rowsIn = (value: unknown): Json[] => (Array.isArray(value) ? value.map(inside) : []);
const whole = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);
const itemsIn = (value: unknown): Item[] => rowsIn(value).flatMap(({ id, key }) => (typeof id === 'string' && typeof key === 'string' ? [{ id, key }] : []));

/** The start of Jira's error text. Jira writes it, so it holds no names of ours. */
const firstError = (body: Json): string => { const list = body.errorMessages; const text = Array.isArray(list) ? list[0] : body.message; return typeof text === 'string' ? text.slice(0, 120) : ''; };

async function ask(tools: Tools, method: string, path: string, endsAt: number, body?: object): Promise<{ status: number; body: Json }> {
  const { answer } = await askPatiently({ method, path, ...(body ? { body: JSON.stringify(body) } : {}) }, { ...tools, endsAt });
  try {
    return { status: answer.status, body: inside(JSON.parse(answer.body)) };
  } catch {
    return { status: answer.status, body: {} };
  }
}

// --- before the press --------------------------------------------------------------------------------------------------

type Found = Omit<Batch, 'id' | 'label' | 'closing'>;

// Rank reasons separately from their wording. An ordinary refusal comes before a missing backlog.
const priority = { noBacklog: 0, other: 1, fields: 2, add: 3, delete: 4 };
type Refusal = { no: string; reason?: keyof typeof priority };

/** Everything that must be true of a space before one item may go in. The first thing that is not comes back as a sentence. */
async function look(tools: Tools, projectId: string, endsAt: number): Promise<(Found & { key: string; single: boolean }) | Refusal> {
  // A site that Atlassian is migrating closes some reads to apps. Remember it, so no sentence below blames the space.
  let moving = false;
  const get = async (path: string) => {
    const answer = await ask(tools, 'GET', path, endsAt);
    if (isRestricted(answer.status, firstError(answer.body))) moving = true;
    return answer;
  };
  const space = await get(`/rest/api/3/project/${projectId}`);
  if (space.status === 429) return { no: BUSY };
  if (moving) return { no: RESTRICTED };
  if (space.status !== 200 || String(space.body.id) !== projectId) return { no: "You can't open this space." };
  const name = String(space.body.name ?? '').slice(0, 80);
  if (space.body.projectTypeKey === 'service_desk') return { no: 'This space is a service desk, and its customers could get mail. Pick another space.' };
  if (space.body.archived === true) return { no: 'This space is archived. Pick another one.' };

  // A change of permissions can help only on a board with a backlog.
  const boards = await get(`/rest/agile/1.0/board?projectKeyOrId=${projectId}&maxResults=50`);
  let board: { boardId: string; board: string; items: number } | undefined;
  let long = false;
  for (const row of rowsIn(boards.body.values)) {
    if (board) break;
    const { status, body } = await get(countPath(String(row.id)));
    const items = status === 200 ? whole(body.count) : null;
    // A board without a backlog answers 400.
    if (items === null) continue;
    if (items > MOST_THERE) long = true;
    else board = { boardId: String(row.id), board: String(row.name ?? '').slice(0, 80), items };
  }
  if (!board && moving) return { no: RESTRICTED };
  if (!board && long) return { no: 'The backlog of this space is long enough already. It needs no practice items.' };
  if (!board) return { no: 'This space has no board with a backlog. Pick another one.', reason: 'noBacklog' };

  const { body: rights } = await get(`/rest/api/3/mypermissions?projectId=${projectId}&permissions=CREATE_ISSUES,DELETE_ISSUES`);
  if (moving) return { no: RESTRICTED };
  const may = (right: string): boolean => inside(inside(rights.permissions)[right]).havePermission === true;
  if (!may('CREATE_ISSUES')) return { no: `You may not add work items to ${name || 'this space'}.`, reason: 'add' };
  // Nobody should get 60 items that they can't take away again.
  if (!may('DELETE_ISSUES')) return { no: `You may not delete work items in ${name || 'this space'}.`, reason: 'delete' };

  const types = await get(`/rest/api/3/issue/createmeta/${projectId}/issuetypes?maxResults=50`);
  // Why each kind was passed over: statuses, counts and field ids only, never names or text.
  const seen: string[] = [];
  // A kind that Jira did not describe was not refused for its fields. Only a kind we could read may say so.
  let unread = types.status === 200 ? 0 : 1;
  for (const type of rowsIn(types.body.issueTypes)) {
    // The name of a type changes with the language of the site. Its id and its level do not.
    if (type.subtask === true || (type.hierarchyLevel ?? 0) !== 0 || typeof type.id !== 'string') continue;
    const { status, body } = await get(`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${encodeURIComponent(type.id)}?maxResults=200`);
    const fields = rowsIn(body.fields);
    const has = (field: string): boolean => fields.some(({ fieldId }) => fieldId === field);
    const ours = new Set(['summary', 'project', 'issuetype', 'labels', 'reporter']);
    const wants = fields.filter(({ required, hasDefaultValue, fieldId }) => required === true && hasDefaultValue !== true && !ours.has(String(fieldId)));
    if (status === 200 && has('summary') && has('labels') && wants.length === 0) return { projectId, name, ...board, key: String(space.body.key ?? ''), single: rowsIn(boards.body.values).length === 1 && boards.body.isLast !== false, typeId: type.id, bare: has('assignee') };
    if (status !== 200) unread++;
    seen.push([status, fields.length, has('summary') ? 's' : '-', has('labels') ? 'l' : '-', ...wants.map(({ fieldId }) => String(fieldId).slice(0, 40))].join(':'));
  }
  tools.log({ step: 'practice-types', status: types.status, error: firstError(types.body), types: rowsIn(types.body.issueTypes).length, seen: seen.slice(0, 10).join(' ') });
  if (moving) return { no: RESTRICTED };
  if (unread > 0) return { no: 'Jira did not tell us what a new work item in this space needs. Try again.' };
  return { no: 'Every kind of work item in this space needs fields that only you can fill in. Pick another one.', reason: 'fields' };
}

// A preference only. Jira can hide people or restrict this search. Never store the list.
async function justMe(tools: Tools, person: Person, key: string): Promise<boolean> {
  try {
    const answer = await tools.ask({ method: 'GET', path: `/rest/api/3/user/permission/search?projectKey=${encodeURIComponent(key)}&permissions=BROWSE_PROJECTS&maxResults=50` });
    if (answer.status !== 200) return false;
    const people = rowsIn(JSON.parse(answer.body)).filter(row => row.accountType === 'atlassian');
    return people.length === 1 && people[0]?.accountId === person.account;
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return false;
  }
}

/**
 * The spaces that can take practice items, with the emptiest first. It only reads, so a person sees the space, the board
 * and the number before the press. It starts from the boards, because many spaces have none. With `mineOnly` it asks Jira
 * nothing and only says whether this person has a setup to finish or remove.
 */
export const practiceSpaces = bounded(findSpaces);
async function findSpaces(tools: Tools, endsAt: number, person: Person, { projectId, mineOnly = false }: { projectId?: string; mineOnly?: boolean }): Promise<{ spaces: Space[]; why?: string; mine?: Mine }> {
  const owner = ownerOf(await tools.store.salt(), person);
  const batch = await openBatch(tools, owner);
  const mine = batch ? { mine: { batchId: batch.id, projectId: batch.projectId, name: batch.name, made: (await itemsOf(tools, owner, batch.id)).length, ready: (await tools.store.openOwn(owner, readyName(batch.id))) !== undefined, closing: batch.closing } } : {};
  if (mineOnly) return { spaces: [], ...mine };
  let ids = projectId === undefined ? [] : [projectId];
  if (projectId === undefined) {
    const { status, body } = await ask(tools, 'GET', '/rest/agile/1.0/board?maxResults=50', endsAt);
    if (status !== 200) return { spaces: [], why: status === 429 ? BUSY : 'Jira did not give us the list of your boards. Try again.', ...mine };
    const places = rowsIn(body.values).map(({ location }) => inside(location));
    ids = [...new Set(places.flatMap(({ projectId: id, projectTypeKey }) => (whole(Number(id)) && projectTypeKey !== 'service_desk' ? [String(id)] : [])))];
  }
  const choices: { space: Space; rank: number }[] = [];
  let refusal: Refusal | undefined;
  for (let at = 0; at < ids.length && tools.clock() + 1_000 < endsAt; at += AT_ONCE) {
    const options = await Promise.all(ids.slice(at, at + AT_ONCE).map(async id => {
      const found = await look(tools, id, endsAt);
      if ('no' in found) return found;
      const { projectId, name, board, items, single, key } = found;
      const solo = ids.length > 1 && key !== '' && await justMe(tools, person, key);
      return { space: { projectId, name, board, items }, rank: (solo ? 2 : 0) + Number(single) };
    }));
    for (const option of options) {
      if ('no' in option) {
        if (!refusal || priority[option.reason ?? 'other'] > priority[refusal.reason ?? 'other']) refusal = option;
      } else choices.push(option);
    }
  }
  choices.sort((a, b) => Number(a.space.items > 0) - Number(b.space.items > 0) || b.rank - a.rank || a.space.items - b.space.items);
  const spaces = choices.map(choice => choice.space);
  return { spaces: spaces.slice(0, MOST_SPACES), ...(spaces.length === 0 ? { why: refusal?.no ?? 'You have no board yet. Make a space with a backlog first.' } : {}), ...mine };
}

// --- making them -------------------------------------------------------------------------------------------------------

const openBatch = async ({ store }: Tools, owner: string): Promise<Batch | undefined> => (await store.openOwn(owner, BATCH)) as Batch | undefined;

const openPart = async ({ store }: Tools, owner: string, id: string, n: number): Promise<Part | undefined> => (await store.openOwn(owner, partName(id, n))) as Part | undefined;

const partsOf = async (tools: Tools, owner: string, id: string): Promise<Part[]> => (await Promise.all(PARTS.map((n) => openPart(tools, owner, id, n)))).filter((part) => part !== undefined);

/** The setup itself goes last, so one that is half forgotten can still be found and removed. */
async function forget({ store }: Tools, owner: string, id: string): Promise<void> {
  for (const name of [...PARTS.map((n) => partName(id, n)), waitName(id), readyName(id), BATCH]) await store.dropOwn(owner, name);
}

/** Every item that we know we made. */
const confirmed = (parts: readonly Part[]): Item[] => parts.flatMap(part => [...(part.items ?? []), ...(part.matches ?? [])]);
const itemsOf = async (tools: Tools, owner: string, id: string): Promise<Item[]> => confirmed(await partsOf(tools, owner, id));

const titlesOf = ({ n, offset }: Part): readonly string[] =>
  offset === undefined ? (n === 0 ? TITLES.slice(0, 50) : TITLES.slice(50)) : TITLES.slice(offset, offset + SIZE);
const unresolved = (part: Part): boolean => (!part.items || !!part.lost) && confirmed([part]).length < titlesOf(part).length;

/** Everything in this space with the label of this setup: our items, and any copy that somebody made of one. Null when Jira did not say. */
async function withLabel(tools: Tools, { projectId, label }: Batch, endsAt: number): Promise<Labelled[] | null> {
  const path = `/rest/api/3/search/jql?jql=${encodeURIComponent(`project = ${projectId} AND labels = "${label}"`)}&fields=labels,summary,creator,created,issuelinks&maxResults=100`;
  const found: Labelled[] = [];
  for (let token = '', pages = 0; pages < 5; pages++) {
    const { status, body } = await ask(tools, 'GET', `${path}${token === '' ? '' : `&nextPageToken=${encodeURIComponent(token)}`}`, endsAt);
    if (status !== 200 || !Array.isArray(body.issues)) return null;
    for (const row of rowsIn(body.issues)) {
      const item = itemsIn([row])[0];
      if (!item) return null;
      found.push({ ...item, fields: inside(row.fields) });
    }
    if (body.isLast === true) return found;
    token = typeof body.nextPageToken === 'string' ? body.nextPageToken : '';
    if (!token) return null;
  }
  return null;
}

/**
 * Whether a call without an answer can have made this item: by this person, with one of the titles of that call, in the
 * minutes of that call, and with no link. Clone leaves a link. Whatever we can't see counts as a no.
 */
function canBeFrom(part: Part, { account }: Person, fields: Json): boolean {
  const created = Date.parse(String(fields.created));
  return (
    inside(fields.creator).accountId === account &&
    titlesOf(part).includes(String(fields.summary)) &&
    created >= part.askedAt - CLOCKS_MS &&
    created <= part.askedAt + DIED_MS + CLOCKS_MS &&
    Array.isArray(fields.issuelinks) &&
    fields.issuelinks.length === 0
  );
}

/** The items of calls without an answer. Two with one title can't both be ours, and nobody can say which one is, so neither is taken. */
function surelyOurs(found: readonly Labelled[], saved: ReadonlySet<string>, lost: readonly Part[], person: Person): Item[] {
  const titleOf = ({ fields }: Labelled): string => String(fields.summary);
  const taken = new Set(found.filter(({ id }) => saved.has(id)).map(titleOf));
  const can = found.filter(({ id, fields }) => !saved.has(id) && lost.some((part) => canBeFrom(part, person, fields)));
  return can.filter((one) => !taken.has(titleOf(one)) && can.filter((other) => titleOf(other) === titleOf(one)).length === 1).map(({ id, key }) => ({ id, key }));
}

const UNCLEAR = 'Jira gave no clear answer while it made the practice items. Wait half a minute, then go on or remove them.';
const CLEAN_UP = 'We could not confirm every item. Remove the practice items, then start again.';

type Progress = Pick<PracticeStep, 'stop' | 'pending' | 'retryMs'>;

/** Reconcile all missing replies against one search. Never repeat a write on search evidence alone. */
async function recover(tools: Tools, person: Person, owner: string, batch: Batch, parts: Part[], endsAt: number): Promise<Progress> {
  const { clock, store } = tools;
  const missing = parts.filter(unresolved);
  if (missing.some(part => clock() - part.askedAt < DIED_MS)) {
    await tools.wait(PAUSE_MS);
    return {};
  }
  const found = await withLabel(tools, batch, endsAt);
  const saved = parts.flatMap(part => part.items ?? []);
  const ids = new Set(saved.map(item => item.id));
  const expired = missing.every(part => clock() - part.askedAt >= WAIT_MS);
  if (found) {
    for (const part of missing) {
      const matches = surelyOurs(found, ids, [part], person);
      if (matches.length === 0) continue;
      // Search matches are never promoted to ids from a create reply. Removal checks them again.
      part.matches = matches;
      await store.saveOwn(owner, partName(batch.id, part.n), part);
    }
    if (!parts.some(unresolved)) return {};
    if (missing.every(part => !part.items && !part.matches) && found.every(item => ids.has(item.id))) {
      const count = await countAll(tools, batch.boardId, saved, endsAt);
      if (count.agreed && count.seen.walk === batch.items + saved.length) {
        if (expired) {
          for (const part of missing) await store.dropOwn(owner, partName(batch.id, part.n));
        } else await tools.wait(PAUSE_MS);
        return {};
      }
    }
  }
  if (expired) return { stop: CLEAN_UP };
  return { stop: COUNTING, pending: true, retryMs: PAUSE_MS };
}

/** A claim lives under the batch lock, from the last look through the last saved reply. */
async function addParts(tools: Tools, person: Person, owner: string, batch: Batch, endsAt: number): Promise<Progress> {
  const { store, clock } = tools;
  const release = await store.lockBatch(owner, batch.id);
  if (!release) {
    await tools.wait(PAUSE_MS);
    return {};
  }
  try {
    const current = await openBatch(tools, owner);
    if (current?.id !== batch.id || current.closing) return { stop: NOT_THERE };
    const parts = await partsOf(tools, owner, batch.id);
    if (parts.some(part => part.refused)) return { stop: CLEAN_UP };
    if (parts.some(unresolved)) return await recover(tools, person, owner, batch, parts, endsAt);

    const slowest = Math.max(0, ...parts.map(part => part.ms ?? 0));
    const room = slowest + 500;
    const missing = slots(batch).filter(n => !parts.some(part => part.n === n));
    if (!batch.small && missing.includes(0)) return { stop: CLEAN_UP };
    // A part that needs almost the whole step would be put off to the next step for ever.
    if (room + BEFORE_MS > STEP_MS) return { stop: CLEAN_UP };
    if (clock() + room > endsAt) return {};
    const wave = missing.slice(0, 3);
    const results = await Promise.allSettled(wave.map(async n => {
      const name = partName(batch.id, n);
      const part: Part = { n, askedAt: clock(), offset: batch.small ? n * SIZE : 50 };
      if (!(await store.saveOwn(owner, name, part, true))) return;
      if (clock() + room > endsAt) {
        await store.dropOwn(owner, name);
        return;
      }
      return sendPart(tools, owner, batch, part);
    }));
    // A failed sibling must not release the lock while the other writes are still in flight.
    const faults = results.filter(result => result.status === 'rejected');
    const fault = faults.find(result => wantsAccess(result.reason)) ?? faults[0];
    if (fault) throw fault.reason;
    const replies = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    if (replies.some(reply => reply.refused)) {
      if (!parts.length && replies.length === wave.length && replies.every(reply => reply.refused === 'all')) {
        await store.dropOwn(owner, BATCH);
        return { stop: 'Jira did not take these practice items. Pick another space.' };
      }
      return { stop: 'Jira did not take these practice items. Remove the ones that are there.' };
    }
    const retryMs = Math.max(0, ...replies.map(reply => reply.retryMs ?? 0));
    if (retryMs) return { stop: BUSY, retryMs };
    if (replies.some(reply => reply.unknown)) return { stop: UNCLEAR, pending: true };
    return {};
  } finally {
    await release();
  }
}

async function sendPart(tools: Tools, owner: string, batch: Batch, part: Part): Promise<{ refused?: 'all' | 'some'; retryMs?: number; unknown?: true }> {
  const { store, clock } = tools;
  const name = partName(batch.id, part.n);
  const issueUpdates = titlesOf(part).map(summary => ({
    fields: { project: { id: batch.projectId }, issuetype: { id: batch.typeId }, summary, labels: [LABEL, batch.label], ...(batch.bare ? { assignee: null } : {}) },
  }));
  const start = clock();
  let status = 0;
  let made = 0;
  try {
    // Retry a rate limit on the next step only. A waiting writer must not outlive the lock.
    const answer = await tools.ask({ method: 'POST', path: '/rest/api/3/issue/bulk', body: JSON.stringify({ issueUpdates }) });
    status = answer.status;
    let body: Json = {};
    try { body = inside(JSON.parse(answer.body)); } catch { /* No ids. Keep the claim unless Jira refused. */ }
    const items = itemsIn(body.issues);
    made = items.length;
    if (!made) {
      if (!REFUSED.includes(status)) return { unknown: true };
      await store.dropOwn(owner, name);
      return status === 429 ? { retryMs: Math.max(PAUSE_MS, retryAfterMs(answer.headers, clock()) ?? PAUSE_MS) } : { refused: 'all' };
    }
    const errors = rowsIn(body.errors).length;
    await store.saveOwn(owner, name, { ...part, items, ms: clock() - start, lost: made + errors < issueUpdates.length, refused: errors > 0 } satisfies Part);
    return errors ? { refused: 'some' } : {};
  } catch (error) {
    if (wantsAccess(error)) await store.dropOwn(owner, name);
    throw error;
  } finally {
    tools.log({ step: 'practice', part: part.n, made, status, ms: clock() - start });
  }
}

interface Counted {
  seen: Numbers;
  /** The ways that were asked. From the day when the old call is gone, the other three have to do. */
  asked: (keyof Numbers)[];
  /** Every number is the same, and our own count holds every item that we made. */
  agreed: boolean;
}

interface BoardSearch {
  boardId?: string;
  /** Resume a long list here. The offered board is always checked first. */
  next?: number;
}

/** A board can belong to the project and still filter out every item we made. */
async function boardForBatch(tools: Tools, batch: Batch, endsAt: number, start = 0): Promise<BoardSearch & { checkedAll: boolean }> {
  const jql = encodeURIComponent(`labels = "${batch.label}"`);
  const batchCount = async (id: string) => {
    const path = BACKLOG.replace('{boardId}', encodeURIComponent(id));
    const { status, body } = await ask(tools, 'GET', `${path}?jql=${jql}&maxResults=1&fields=id`, endsAt);
    if (USE_REPLACEMENT.includes(status)) {
      const count = await ask(tools, 'GET', `${countPath(id)}?jql=${jql}`, endsAt);
      return count.status === 200 ? whole(count.body.count) : null;
    }
    return status === 200 ? whole(body.total) : null;
  };
  const offered = await batchCount(batch.boardId);
  if (offered === TITLES.length) return { boardId: batch.boardId, checkedAll: false };
  const { ids, complete } = await projectBoardIds(tools, batch.projectId, endsAt);
  const others = ids.filter(id => id !== batch.boardId);
  const end = Math.min(others.length, start + BOARDS_PER_STEP - 1);
  // A partial pass can find a match, but it cannot rule out all the boards.
  let checkedAll = complete && start === 0 && end === others.length && offered !== null && offered < TITLES.length;
  for (let at = start; at < end; at += AT_ONCE) {
    if (tools.clock() >= endsAt) return { checkedAll: false, next: at };
    const group = others.slice(at, Math.min(end, at + AT_ONCE));
    const counts = await Promise.all(group.map(batchCount));
    for (const [i, id] of group.entries()) {
      const total = counts[i];
      if (total != null && total < TITLES.length) continue;
      checkedAll = false;
      if (total !== TITLES.length) continue;
      // Only size a match. A large board would make every later count read too many pages.
      const size = await ask(tools, 'GET', countPath(id), endsAt);
      const items = size.status === 200 ? whole(size.body.count) : null;
      if (items !== null && items <= MOST_THERE) return { boardId: id, checkedAll: false };
    }
  }
  return end < others.length ? { checkedAll: false, next: end } : { checkedAll };
}

/** Asks for the same list in four ways. The last two read all of it, so they wait until the quick ones agree. */
async function countAll(tools: Tools, boardId: string, items: readonly Item[], endsAt: number): Promise<Counted> {
  const known = tools.catalogue.entries.find(({ id }) => id === `GET ${BACKLOG}`);
  if (!known?.replacement || !known.countCall) throw new Error('The catalogue has lost the backlog call.');
  const get = (path: string) => ask(tools, 'GET', path.replace('{boardId}', encodeURIComponent(boardId)), endsAt);
  const [old, count] = await Promise.all([get(`${known.path}?maxResults=1&fields=id`), get(known.countCall.replace(/^GET /, ''))]);
  const seen: Numbers = { old: old.status === 200 ? whole(old.body.total) : null, new: null, count: count.status === 200 ? whole(count.body.count) : null, walk: null };
  const asked: Counted['asked'] = USE_REPLACEMENT.includes(old.status) ? ['count'] : ['old', 'count'];
  if (seen.count === null || seen.count < items.length || asked.some((way) => seen[way] !== seen.count)) return { seen, asked, agreed: false };
  asked.push('new', 'walk');

  let rows = 0;
  for (let token = ''; ; ) {
    const page = await get(`${known.replacement.path}?fields=id&maxResults=100${token === '' ? '' : `&nextPageToken=${encodeURIComponent(token)}`}`);
    if (page.status !== 200) return { seen, asked, agreed: false };
    rows += rowsIn(page.body.issues).length;
    token = typeof page.body.nextPageToken === 'string' ? page.body.nextPageToken : '';
    if (page.body.isLast === true || token === '' || rows > 10 * MOST_THERE) break;
  }
  seen.new = rows;

  const describer = makeDescriber(known, []);
  const asking = describer.about({ method: 'GET', path: known.replacement.path.replace('{boardId}', encodeURIComponent(boardId)), as: 'user' });
  const start = startCounting({ attemptId: '', who: '', path: describer.walkPath(asking) ?? '', targetSha256: asking.targetSha256, now: tools.clock() });
  const counting = await countOn(start, { ...tools, endsAt, points: 20 * MOST_THERE, describer });
  const walk = walkOf(counting);
  seen.walk = walk.failures === 0 && walk.ended === 'isLast' ? walk.uniqueIds : null;
  const ids = new Set(counting.ids);
  return { seen, asked, agreed: seen.new === seen.count && seen.walk === seen.count && items.every(({ id }) => ids.has(id)) };
}

/**
 * One step of the setup. The page calls it until `ready` is true or `stop` says why it can't go on. Every step writes down
 * what it did before it answers, so a setup that stopped in the middle can be finished or removed.
 */
export const makePractice = bounded(makeStep);
async function makeStep(tools: Tools, endsAt: number, person: Person, input: { projectId: string; batchId?: string }): Promise<PracticeStep> {
  const { store, clock } = tools;
  const owner = ownerOf(await store.salt(), person);
  let batch = await openBatch(tools, owner);
  const stopAt = async (stop: string): Promise<PracticeStep> => ({ batchId: batch?.id ?? '', made: batch ? (await itemsOf(tools, owner, batch.id)).length : 0, ready: false, before: batch?.items ?? 0, seen: null, stop });

  if (input.batchId !== undefined && batch?.id !== input.batchId) return { batchId: '', made: 0, ready: false, before: 0, seen: null, stop: NOT_THERE };
  if (!batch) {
    const found = await look(tools, input.projectId, endsAt);
    if ('no' in found) return stopAt(found.no);
    const id = randomUUID();
    const fresh: Batch = { ...found, small: true, id, label: `before-it-breaks-${id.slice(0, 8)}`, closing: false };
    batch = (await store.saveOwn(owner, BATCH, fresh, true)) ? fresh : await openBatch(tools, owner);
    if (!batch) return stopAt(NOT_THERE);
  }
  if (batch.projectId !== input.projectId) return stopAt(`You have practice items in ${batch.name} already. Remove those first.`);
  if (batch.closing) return stopAt('Some of these practice items still wait to be removed. Press remove again.');
  const { id: batchId, items: before } = batch;

  const parts = await partsOf(tools, owner, batchId);
  const items = confirmed(parts);
  if (parts.length !== slots(batch).length || parts.some(unresolved)) {
    const result = await addParts(tools, person, owner, batch, endsAt);
    const made = (await itemsOf(tools, owner, batchId)).length;
    if (result.stop && (await openBatch(tools, owner))?.id !== batchId) return { ...result, batchId: '', made: 0, ready: false, before, seen: null };
    return { batchId, made, ready: false, before, seen: null, ...result };
  }
  if (items.length !== TITLES.length) return stopAt(CLEAN_UP);
  if ((await store.openOwn(owner, readyName(batchId))) !== undefined) return { batchId, made: items.length, ready: true, before, seen: null };

  const waiting = (await store.openOwn(owner, waitName(batchId))) as (BoardSearch & { since: number }) | undefined;
  const since = waiting?.since ?? clock();
  if (waiting) await tools.wait(PAUSE_MS);
  else await store.saveOwn(owner, waitName(batchId), { since });
  const { checkedAll, ...search } = waiting?.boardId
    ? { boardId: waiting.boardId, checkedAll: false }
    : await boardForBatch(tools, batch, endsAt, waiting?.next);
  const { boardId } = search;
  if (boardId !== waiting?.boardId || search.next !== waiting?.next) {
    await store.saveOwn(owner, waitName(batchId), { since, ...search });
  }
  // Keep the offered board's counts while indexing catches up.
  const { seen, agreed, asked } = await countAll(tools, boardId ?? batch.boardId, items, endsAt);
  const prior = boardId && boardId !== batch.boardId ? Math.max(0, (seen.old ?? seen.count ?? 0) - items.length) : before;
  const step = { batchId, made: items.length, ready: agreed, before: prior, seen };
  tools.log({ step: 'practice-wait', made: items.length, ready: agreed, old: seen.old ?? -1, new: seen.new ?? -1, count: seen.count ?? -1, walk: seen.walk ?? -1 });
  if (agreed) {
    // Another window may have taken the items away while we counted.
    const now = await openBatch(tools, owner);
    if (now?.id !== batchId || now.closing) return { batchId: '', made: 0, ready: false, before: 0, seen: null, stop: NOT_THERE };
    await store.saveOwn(owner, readyName(batchId), { at: clock() });
    return step;
  }
  // Search can find all the items before any board counts them.
  if (clock() - since < COUNT_MS) return step;
  let filtered = false;
  if (checkedAll && seen.count !== null && (!asked.includes('old') || seen.old === seen.count)) {
    const indexed = new Set((await withLabel(tools, batch, endsAt))?.map(item => item.id));
    filtered = items.every(item => indexed.has(item.id));
  }
  // Retry an unfinished filter check next press. A matched board or two different counts still need time to catch up.
  const countsDiffer = seen.old !== null && seen.count !== null && seen.old !== seen.count;
  if (boardId || filtered || (checkedAll && countsDiffer)) await store.dropOwn(owner, waitName(batchId));
  return { ...step, stop: filtered ? PRACTICE_FILTERED : PRACTICE.late };
}

// --- taking them away --------------------------------------------------------------------------------------------------

type Left = { id: string; key: string; why: string; again: boolean };

const NOT_SURE = 'We can not be sure that we made this one. Look at it, and delete it yourself if nobody needs it.';

/**
 * Looks at one item and removes it only when we made it and nobody has touched it. Whatever we can't see counts as
 * touched. `ours` is asked again about an item that we had to look for, and is always a no for a copy.
 */
async function removeOne(tools: Tools, { id, key }: Item, ours: (fields: Json) => boolean, label: string, endsAt: number): Promise<Left | 'gone'> {
  const stays = (why: string, again = false): Left => ({ id, key, why, again });
  const path = `/rest/api/3/issue/${encodeURIComponent(id)}`;
  const { status, body } = await ask(tools, 'GET', `${path}?fields=labels,summary,creator,created,comment,worklog,attachment,subtasks,issuelinks&expand=changelog`, endsAt);
  if (status === 404) return 'gone';
  if (status !== 200) return stays('We could not look at it.', true);
  const fields = inside(body.fields);
  if (!ours(fields)) return stays(NOT_SURE);
  const changes = whole(inside(body.changelog).total);
  const comments = whole(inside(fields.comment).total);
  if (changes === null || comments === null) return stays('We could not see whether somebody changed it.');
  const labelled = Array.isArray(fields.labels) && fields.labels.includes(label);
  // Jira leaves a field out when the space does not use it. One that is there in a shape we don't know is a thing we can't see.
  const lists = [fields.attachment, fields.subtasks, fields.issuelinks];
  const work = fields.worklog ?? null;
  if (lists.some((list) => list !== undefined && list !== null && !Array.isArray(list)) || (work !== null && whole(inside(work).total) === null)) return stays('We could not see whether somebody changed it.');
  const added = (whole(inside(work).total) ?? 0) + rowsIn(fields.attachment).length + rowsIn(fields.subtasks).length + rowsIn(fields.issuelinks).length;
  if (!labelled || changes + comments + added > 0) return stays('Somebody changed it.');
  const { status: done } = await ask(tools, 'DELETE', path, endsAt);
  if (done === 204 || done === 404) return 'gone';
  return done === 403 ? stays('You may not delete it.') : stays('Jira did not delete it.', true);
}

/** Removes the items of this setup that nobody has changed, and names each one that it leaves. */
export const removePractice = bounded(removeStep);
async function removeStep(tools: Tools, endsAt: number, person: Person, { batchId }: { batchId: string }): Promise<Removed> {
  const { store } = tools;
  const owner = ownerOf(await store.salt(), person);
  const release = await store.lockBatch(owner, batchId);
  if (!release) return { batchId, removed: 0, left: [], again: true, stop: COUNTING };
  try {
    return await removeBatch(tools, person, owner, batchId, endsAt);
  } finally {
    await release();
  }
}

async function removeBatch(tools: Tools, person: Person, owner: string, batchId: string, endsAt: number): Promise<Removed> {
  const { store, clock } = tools;
  const batch = await openBatch(tools, owner);
  if (batch?.id !== batchId) return { batchId, removed: 0, left: [], again: false, stop: NOT_THERE };
  // From here on no window adds another item.
  if (!batch.closing) await store.saveOwn(owner, BATCH, { ...batch, closing: true } satisfies Batch);
  const parts = await partsOf(tools, owner, batchId);
  if (parts.some(({ items, askedAt }) => !items && clock() - askedAt < DIED_MS)) return { batchId, removed: 0, left: [], again: true, stop: 'The items are still being made. Wait half a minute, then press remove.' };

  const lostParts = parts.filter(({ items, lost }) => !items || lost);
  const saved = parts.flatMap(({ items }) => items ?? []);
  const ids = new Set(saved.map(({ id }) => id));
  // Leave time to remove confirmed ids even if the label search never answers.
  const searchEnd = Math.min(endsAt, clock() + 3_000);
  let found: Labelled[] | null;
  try {
    found = await withLabel(within(tools, searchEnd), batch, searchEnd);
  } catch (error) {
    if (wantsAccess(error)) throw error;
    found = null;
  }
  const expected = parts.reduce((sum, part) => sum + titlesOf(part).length, 0);
  const visible = new Set([...ids, ...(found ?? []).map(item => item.id)]);
  const uncertain = lostParts.length > 0 && (!found || visible.size < expected);
  if (uncertain && !batch.cleanup && lostParts.some(part => clock() - part.askedAt < WAIT_MS)) {
    return { batchId, removed: 0, left: [], again: true, stop: COUNTING };
  }
  const looked = found === null ? [] : surelyOurs(found, ids, lostParts, person);
  const sure = new Set(looked.map(({ id }) => id));
  const rest = (found ?? []).filter(({ id }) => !ids.has(id) && !sure.has(id));
  const remaining = batch.cleanup && new Set(batch.cleanup.remaining.map(item => item.id));
  const work = [
    // Jira gave us these ids when it made the items. Nothing else is needed to know that they are ours.
    ...saved.map((item) => ({ item, ours: () => true, counts: true })),
    ...looked.map((item) => ({ item, ours: (fields: Json) => lostParts.some((part) => canBeFrom(part, person, fields)), counts: true })),
    // Copies, and whatever else carries the label. They are only looked at, so that we can name them.
    ...rest.map(({ id, key }) => ({ item: { id, key }, ours: () => false, counts: false })),
  ].filter(({ item, counts }) => !remaining || remaining.has(item.id) || (!counts && !batch.cleanup?.kept.some(({ id }) => id === item.id)));

  let removed = 0;
  const left: Left[] = [...(batch.cleanup?.kept ?? [])];
  // An item that we only know from a search is safe to delete only while a search finds it. A search that failed says nothing.
  for (const item of batch.cleanup?.remaining ?? []) {
    if (!work.some(row => row.item.id === item.id)) left.push(found === null ? { ...item, why: 'We could not look at it.', again: true } : { ...item, why: NOT_SURE, again: false });
  }
  if (uncertain && !batch.cleanup) {
    left.push({ id: batch.label, key: batch.label, why: 'We could not confirm every item. Search Jira for this label before you start again.', again: false });
  }
  if (found === null && !uncertain && !left.some(({ id }) => id === batch.label)) {
    left.push({ id: batch.label, key: batch.label, why: 'We could not look for copies of these items. Search Jira for this label.', again: false });
  }
  while (work.length > 0) {
    const some = work.splice(0, AT_ONCE);
    // Each look and delete takes about a second. What does not fit stays for the next press.
    const inTime = clock() < endsAt - 4_000;
    const late = ({ item }: (typeof some)[number]): Left => ({ ...item, why: 'There was no time left for it. Press remove again.', again: true });
    const fates = inTime ? await Promise.all(some.map(({ item, ours }) => removeOne(tools, item, ours, batch.label, endsAt))) : some.map(late);
    for (const [n, fate] of fates.entries()) {
      if (fate !== 'gone') left.push(fate);
      else if (some[n]?.counts) removed += 1;
    }
  }
  const retry = left.filter(one => one.again).map(({ id, key }) => ({ id, key }));
  const again = retry.length > 0;
  tools.log({ step: 'practice-remove', removed, left: left.length, again });
  if (!again) await forget(tools, owner, batchId);
  else {
    // Keep the original replies intact. A match from search must pass the same checks on every press.
    const cleanup = { remaining: retry, kept: left.filter(one => !one.again) };
    await store.saveOwn(owner, BATCH, { ...batch, closing: true, cleanup } satisfies Batch);
  }
  return { batchId, removed, left: left.map(({ key, why }) => ({ key, why })), again };
}
