import { randomUUID } from 'node:crypto';
import { Plain } from '../plain.ts';
import { ownerOf, type Person, type Tools } from '../proof/check.ts';
import { makeDescriber } from '../proof/describe.ts';
import { countOn, startCounting, walkOf } from '../proof/walk.ts';
import { wantsAccess } from './ask.ts';
import { askPatiently } from './door.ts';
import { TITLES } from './practice-titles.ts';

// Practice items, for a Jira where no list is long enough to check anything. A person picks a space and presses once. We
// add 60 items with a label, wait until Jira counts them in every way, and take them away again with one more press.
// Every item belongs to the person who pressed. We remove only what we made and what nobody has touched since.

/** On every practice item, so that anybody can find them. Each setup has one more label of its own. */
export const LABEL = 'before-it-breaks-practice';
/** Jira's call for many items takes 50 at once. */
const SIZES: readonly number[] = [50, TITLES.length - 50];
/** A list that is longer already needs no practice items, and waiting on it would cost too much. */
const MOST_THERE = 200;
/** After this we stop waiting by ourselves and say what is late. */
export const WAIT_MS = 120_000;
const PAUSE_MS = 2_000;
/** A setup that asked Jira for items and never wrote down the answer has died by then. A step ends after 25 seconds. */
export const DIED_MS = 30_000;
const MOST_SPACES = 5;
const AT_ONCE = 5;
const STEP_MS = 20_000;

const BACKLOG = 'GET /rest/agile/1.0/board/{boardId}/backlog';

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

interface Item {
  id: string;
  key: string;
}

/** One setup of one person. It is written down before anything is made. */
interface Batch extends Space {
  id: string;
  boardId: string;
  typeId: string;
  label: string;
  /** True when the items can be made with nobody on them. */
  bare: boolean;
  ready: boolean;
  closing: boolean;
}

/** One of the two calls that add items. `items` is missing while nobody knows what became of it. */
interface Part {
  askedAt: number;
  items?: Item[];
}

const BATCH = 'practice';
const WAIT = 'practice-wait';
const partName = (n: number): string => `practice-part-${n}`;

const NOT_THERE = 'We could not find these practice items. They may be gone already, or somebody else made them.';
const BUSY = 'Jira is busy. Try again in a minute.';

type Json = Record<string, unknown>;

const inside = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const rowsIn = (value: unknown): Json[] => (Array.isArray(value) ? value.map(inside) : []);
const whole = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);
const itemsIn = (value: unknown): Item[] => rowsIn(value).flatMap(({ id, key }) => (typeof id === 'string' && typeof key === 'string' ? [{ id, key }] : []));

async function ask(tools: Tools, method: string, path: string, endsAt: number, body?: object): Promise<{ status: number; body: Json }> {
  const { answer } = await askPatiently({ method, path, ...(body ? { body: JSON.stringify(body) } : {}) }, { ...tools, endsAt });
  try {
    return { status: answer.status, body: inside(JSON.parse(answer.body)) };
  } catch {
    return { status: answer.status, body: {} };
  }
}

// --- before the press --------------------------------------------------------------------------------------------------

type Found = Omit<Batch, 'id' | 'label' | 'ready' | 'closing'>;

/** Everything that must be true of a space before one item may go in. The first thing that is not comes back as a sentence. */
async function look(tools: Tools, projectId: string, endsAt: number): Promise<Found | { no: string }> {
  const get = (path: string) => ask(tools, 'GET', path, endsAt);
  const space = await get(`/rest/api/3/project/${projectId}`);
  if (space.status === 429) return { no: BUSY };
  if (space.status !== 200 || String(space.body.id) !== projectId) return { no: "You can't open this space." };
  const name = String(space.body.name ?? '').slice(0, 80);
  if (space.body.projectTypeKey === 'service_desk') return { no: 'This space is a service desk, and its customers could get mail. Pick another space.' };
  if (space.body.archived === true) return { no: 'This space is archived. Pick another one.' };

  const { body: rights } = await get(`/rest/api/3/mypermissions?projectId=${projectId}&permissions=CREATE_ISSUES,DELETE_ISSUES`);
  const may = (right: string): boolean => inside(inside(rights.permissions)[right]).havePermission === true;
  if (!may('CREATE_ISSUES')) return { no: 'You may not add work items to this space. Pick another one.' };
  // Nobody should get 60 items that they can't take away again.
  if (!may('DELETE_ISSUES')) return { no: 'You may not delete work items in this space, so we could not clean up. Pick another one.' };

  const boards = await get(`/rest/agile/1.0/board?projectKeyOrId=${projectId}&maxResults=50`);
  let board: { boardId: string; board: string; items: number } | undefined;
  let long = false;
  for (const row of rowsIn(boards.body.values)) {
    if (board) break;
    const { status, body } = await get(`/rest/software/1.0/board/${encodeURIComponent(String(row.id))}/backlog/approximate-count`);
    const items = status === 200 ? whole(body.count) : null;
    // A board without a backlog answers 400.
    if (items === null) continue;
    if (items > MOST_THERE) long = true;
    else board = { boardId: String(row.id), board: String(row.name ?? '').slice(0, 80), items };
  }
  if (!board) return { no: long ? 'The backlog of this space is long enough already. It needs no practice items.' : 'This space has no board with a backlog. Pick another one.' };

  const types = await get(`/rest/api/3/issue/createmeta/${projectId}/issuetypes?maxResults=50`);
  for (const type of rowsIn(types.body.issueTypes)) {
    // The name of a type changes with the language of the site. Its id and its level do not.
    if (type.subtask === true || (type.hierarchyLevel ?? 0) !== 0 || typeof type.id !== 'string') continue;
    const { status, body } = await get(`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${encodeURIComponent(type.id)}?maxResults=200`);
    const fields = rowsIn(body.fields);
    const has = (field: string): boolean => fields.some(({ fieldId }) => fieldId === field);
    const ours = new Set(['summary', 'project', 'issuetype', 'labels', 'reporter']);
    const wants = fields.filter(({ required, hasDefaultValue, fieldId }) => required === true && hasDefaultValue !== true && !ours.has(String(fieldId)));
    if (status === 200 && has('summary') && has('labels') && wants.length === 0) return { projectId, name, ...board, typeId: type.id, bare: has('assignee') };
  }
  return { no: 'Every kind of work item in this space needs fields that only you can fill in. Pick another one.' };
}

/**
 * The spaces that can take practice items, with the emptiest first. It only reads, so a person sees the space, the board
 * and the number before the press. It starts from the boards, because many spaces have none.
 */
export async function practiceSpaces(tools: Tools, person: Person, { projectId }: { projectId?: string }): Promise<{ spaces: Space[]; why?: string; mine?: Mine }> {
  const owner = ownerOf(await tools.store.salt(), person);
  const endsAt = tools.clock() + STEP_MS;
  const batch = await openBatch(tools, owner);
  const mine = batch ? { mine: { batchId: batch.id, projectId: batch.projectId, name: batch.name, made: (await itemsOf(tools, owner)).length, ready: batch.ready, closing: batch.closing } } : {};
  let ids = projectId === undefined ? [] : [projectId];
  if (projectId === undefined) {
    const { status, body } = await ask(tools, 'GET', '/rest/agile/1.0/board?maxResults=50', endsAt);
    if (status !== 200) return { spaces: [], why: status === 429 ? BUSY : 'Jira did not give us the list of your boards. Try again.', ...mine };
    const places = rowsIn(body.values).map(({ location }) => inside(location));
    ids = [...new Set(places.flatMap(({ projectId: id, projectTypeKey }) => (whole(Number(id)) && projectTypeKey !== 'service_desk' ? [String(id)] : [])))];
  }
  const spaces: Space[] = [];
  let why: string | undefined;
  for (let at = 0; at < ids.length && spaces.length < MOST_SPACES && tools.clock() < endsAt; at += AT_ONCE) {
    for (const found of await Promise.all(ids.slice(at, at + AT_ONCE).map((id) => look(tools, id, endsAt)))) {
      if ('no' in found) why ??= found.no;
      else spaces.push({ projectId: found.projectId, name: found.name, board: found.board, items: found.items });
    }
  }
  spaces.sort((a, b) => a.items - b.items);
  return { spaces: spaces.slice(0, MOST_SPACES), ...(spaces.length === 0 ? { why: why ?? 'You have no board yet. Make a space with a backlog first.' } : {}), ...mine };
}

// --- making them -------------------------------------------------------------------------------------------------------

const openBatch = async ({ store }: Tools, owner: string): Promise<Batch | undefined> => (await store.openOwn(owner, BATCH)) as Batch | undefined;

const openPart = async ({ store }: Tools, owner: string, n: number): Promise<Part | undefined> => (await store.openOwn(owner, partName(n))) as Part | undefined;

const partsOf = async (tools: Tools, owner: string): Promise<Part[]> => (await Promise.all(SIZES.map((_, n) => openPart(tools, owner, n)))).filter((part) => part !== undefined);

/** Every item that we know we made. */
const itemsOf = async (tools: Tools, owner: string): Promise<Item[]> => (await partsOf(tools, owner)).flatMap(({ items }) => items ?? []);

/** The items of this setup that Jira's search can find. A setup that died in the middle finds its own again with it. */
async function withLabel(tools: Tools, { projectId, label }: Batch, endsAt: number): Promise<Item[] | null> {
  const jql = encodeURIComponent(`project = ${projectId} AND labels = "${label}"`);
  const { status, body } = await ask(tools, 'GET', `/rest/api/3/search/jql?jql=${jql}&fields=labels&maxResults=100`, endsAt);
  return status === 200 ? itemsIn(body.issues) : null;
}

/** Adds one part, at most once. The claim is written before Jira is asked, so two windows can't both add it. */
async function addPart(tools: Tools, owner: string, batch: Batch, n: number, endsAt: number): Promise<Item[] | 'busy'> {
  const { store, clock } = tools;
  const name = partName(n);
  const there = await openPart(tools, owner, n);
  if (there) {
    // Somebody asked and never wrote the answer down: another window that is still at it, or one that died.
    if (clock() - there.askedAt < DIED_MS) return 'busy';
    const found = await withLabel(tools, batch, endsAt);
    if (found === null) return 'busy';
    const saved = new Set((await itemsOf(tools, owner)).map(({ id }) => id));
    const lost = found.filter(({ id }) => !saved.has(id));
    if (lost.length === 0) {
      // Nothing arrived. The claim is opened again, and the next step makes this part.
      await store.dropOwn(owner, name);
      return 'busy';
    }
    await store.saveOwn(owner, name, { askedAt: there.askedAt, items: lost } satisfies Part);
    return lost;
  }

  const askedAt = clock();
  if (!(await store.saveOwn(owner, name, { askedAt } satisfies Part, true))) return 'busy';
  const from = SIZES.slice(0, n).reduce((sum, size) => sum + size, 0);
  const issueUpdates = TITLES.slice(from, from + (SIZES[n] ?? 0)).map((summary) => ({
    fields: { project: { id: batch.projectId }, issuetype: { id: batch.typeId }, summary, labels: [LABEL, batch.label], ...(batch.bare ? { assignee: null } : {}) },
  }));
  let given: Awaited<ReturnType<typeof ask>>;
  try {
    given = await ask(tools, 'POST', '/rest/api/3/issue/bulk', endsAt, { issueUpdates });
  } catch (error) {
    // Forge asks for access before anything goes out, so nothing was made. After any other error nobody can say.
    if (wantsAccess(error)) await store.dropOwn(owner, name);
    throw error;
  }
  const items = itemsIn(given.body.issues);
  if (items.length === 0 && given.status >= 500) throw new Plain('Jira broke while it made the practice items. Wait half a minute, then go on or remove them.');
  if (items.length === 0) {
    await store.dropOwn(owner, name);
    throw new Plain(given.status === 429 ? BUSY : 'Jira did not take the practice items. Pick another space.');
  }
  await store.saveOwn(owner, name, { askedAt, items } satisfies Part);
  tools.log({ step: 'practice', part: n, made: items.length, status: given.status });
  return items;
}

interface Counted {
  seen: Numbers;
  /** The ways that were asked. From the day when the old call is gone, the other three have to do. */
  asked: (keyof Numbers)[];
  /** Every number is the same, and our own count holds every item that we made. */
  agreed: boolean;
}

/** Asks for the same list in four ways. The last two read all of it, so they wait until the quick ones agree. */
async function countAll(tools: Tools, { boardId }: Batch, items: readonly Item[], endsAt: number): Promise<Counted> {
  const known = tools.catalogue.entries.find(({ id }) => id === BACKLOG);
  if (!known?.replacement || !known.countCall) throw new Error('The catalogue has lost the backlog call.');
  const get = (path: string) => ask(tools, 'GET', path.replace('{boardId}', encodeURIComponent(boardId)), endsAt);
  const [old, count] = await Promise.all([get(`${known.path}?maxResults=1&fields=id`), get(known.countCall.replace(/^GET /, ''))]);
  const seen: Numbers = { old: old.status === 200 ? whole(old.body.total) : null, new: null, count: count.status === 200 ? whole(count.body.count) : null, walk: null };
  const asked: Counted['asked'] = [401, 404, 410].includes(old.status) ? ['count'] : ['old', 'count'];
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

const WAYS: Record<keyof Numbers, string> = { old: 'the old call', new: 'the new call', count: "Jira's count call", walk: 'our own count' };

/** Names each way to count that does not say the number yet. One that was not asked waits for the others, so it is not late. */
function lateOnes({ seen, asked }: Counted, expected: number): string {
  const late = asked.filter((way) => seen[way] !== expected).map((way) => `${WAYS[way]} (${seen[way] ?? 'no answer'})`);
  return `Two minutes are over. Still late: ${late.length > 0 ? late.join(', ') : `${WAYS.walk}, it misses some of the new items`}. We wait for ${expected}. Wait again, or remove the practice items.`;
}

/**
 * One step of the setup. The page calls it until `ready` is true or `stop` says why it can't go on. Every step writes down
 * what it did before it answers, so a setup that stopped in the middle can be finished or removed.
 */
export async function makePractice(tools: Tools, person: Person, input: { projectId: string; batchId?: string }): Promise<PracticeStep> {
  const { store, clock } = tools;
  const owner = ownerOf(await store.salt(), person);
  const endsAt = clock() + STEP_MS;
  let batch = await openBatch(tools, owner);
  const stopAt = async (stop: string): Promise<PracticeStep> => ({ batchId: batch?.id ?? '', made: batch ? (await itemsOf(tools, owner)).length : 0, ready: false, before: batch?.items ?? 0, seen: null, stop });

  if (input.batchId !== undefined && batch?.id !== input.batchId) return { batchId: '', made: 0, ready: false, before: 0, seen: null, stop: NOT_THERE };
  if (!batch) {
    const found = await look(tools, input.projectId, endsAt);
    if ('no' in found) return stopAt(found.no);
    const id = randomUUID();
    const fresh: Batch = { ...found, id, label: `before-it-breaks-${id.slice(0, 8)}`, ready: false, closing: false };
    batch = (await store.saveOwn(owner, BATCH, fresh, true)) ? fresh : await openBatch(tools, owner);
    if (!batch) return stopAt(NOT_THERE);
  }
  if (batch.projectId !== input.projectId) return stopAt(`You have practice items in ${batch.name} already. Remove those first.`);
  if (batch.closing) return stopAt('Some of these practice items still wait to be removed. Press remove again.');
  const { id: batchId, items: before } = batch;

  const items: Item[] = [];
  for (const n of SIZES.keys()) {
    const had = (await openPart(tools, owner, n))?.items;
    if (had) {
      items.push(...had);
      continue;
    }
    const added = await addPart(tools, owner, batch, n, endsAt);
    if (added === 'busy') await tools.wait(PAUSE_MS);
    else items.push(...added);
    return { batchId, made: items.length, ready: false, before, seen: null };
  }
  if (batch.ready) return { batchId, made: items.length, ready: true, before, seen: null };

  const waiting = (await store.openOwn(owner, WAIT)) as { since: number } | undefined;
  const since = waiting?.since ?? clock();
  if (waiting) await tools.wait(PAUSE_MS);
  else await store.saveOwn(owner, WAIT, { since });
  const counted = await countAll(tools, batch, items, endsAt);
  const { seen, agreed } = counted;
  const step = { batchId, made: items.length, ready: agreed, before, seen };
  tools.log({ step: 'practice-wait', made: items.length, ready: agreed, old: seen.old ?? -1, new: seen.new ?? -1, count: seen.count ?? -1, walk: seen.walk ?? -1 });
  if (agreed) {
    await store.saveOwn(owner, BATCH, { ...batch, ready: true } satisfies Batch);
    return step;
  }
  if (clock() - since < WAIT_MS) return step;
  // The next press gets two more minutes.
  await store.dropOwn(owner, WAIT);
  return { ...step, stop: lateOnes(counted, before + items.length) };
}

// --- taking them away --------------------------------------------------------------------------------------------------

type Left = { key: string; why: string; again: boolean };

/** Looks at one item and removes it only when nobody has touched it. Whatever we can't see counts as touched. */
async function removeOne(tools: Tools, { id, key }: Item, label: string, endsAt: number): Promise<Left | 'gone'> {
  const stays = (why: string, again = false): Left => ({ key, why, again });
  const path = `/rest/api/3/issue/${encodeURIComponent(id)}`;
  const { status, body } = await ask(tools, 'GET', `${path}?fields=labels,comment,worklog,attachment,subtasks,issuelinks&expand=changelog`, endsAt);
  if (status === 404) return 'gone';
  if (status !== 200) return stays('We could not look at it.', true);
  const fields = inside(body.fields);
  const changes = whole(inside(body.changelog).total);
  const comments = whole(inside(fields.comment).total);
  if (changes === null || comments === null) return stays('We could not see whether somebody changed it.');
  const labelled = Array.isArray(fields.labels) && fields.labels.includes(label);
  const added = (whole(inside(fields.worklog).total) ?? 0) + rowsIn(fields.attachment).length + rowsIn(fields.subtasks).length + rowsIn(fields.issuelinks).length;
  if (!labelled || changes + comments + added > 0) return stays('Somebody changed it.');
  const { status: done } = await ask(tools, 'DELETE', path, endsAt);
  if (done === 204 || done === 404) return 'gone';
  return done === 403 ? stays('You may not delete it.') : stays('Jira did not delete it.', true);
}

/** Removes the items of this setup that nobody has changed, and names each one that it leaves. */
export async function removePractice(tools: Tools, person: Person, { batchId }: { batchId: string }): Promise<Removed> {
  const { store, clock } = tools;
  const owner = ownerOf(await store.salt(), person);
  const endsAt = clock() + STEP_MS;
  const batch = await openBatch(tools, owner);
  if (batch?.id !== batchId) return { batchId, removed: 0, left: [], again: false, stop: NOT_THERE };
  // From here on no window adds another item.
  if (!batch.closing) await store.saveOwn(owner, BATCH, { ...batch, closing: true } satisfies Batch);
  const parts = await partsOf(tools, owner);
  if (parts.some(({ items, askedAt }) => !items && clock() - askedAt < DIED_MS)) return { batchId, removed: 0, left: [], again: true, stop: 'The items are still being made. Wait half a minute, then press remove.' };

  const all = new Map(parts.flatMap(({ items }) => items ?? []).map((item) => [item.id, item]));
  const found = await withLabel(tools, batch, endsAt);
  for (const item of found ?? []) all.set(item.id, item);
  // Items that nobody wrote down can only be found by the search. Without it we can't say that we are done.
  const lost = found === null && parts.some(({ items }) => !items);

  let removed = 0;
  const left: Left[] = [];
  const waiting = [...all.values()];
  while (waiting.length > 0) {
    const some = waiting.splice(0, AT_ONCE);
    // Each look and delete takes about a second. What does not fit stays for the next press.
    const inTime = clock() < endsAt - 4_000;
    const fates = inTime ? await Promise.all(some.map((item) => removeOne(tools, item, batch.label, endsAt))) : some.map(({ key }) => ({ key, why: 'There was no time left for it. Press remove again.', again: true }));
    for (const fate of fates) {
      if (fate === 'gone') removed += 1;
      else left.push(fate);
    }
  }
  const keep = new Set(left.filter((one) => one.again).map(({ key }) => key));
  const again = keep.size > 0 || lost;
  tools.log({ step: 'practice-remove', removed, left: left.length, again });
  // What is still to do is written down before anything is forgotten.
  if (again) await store.saveOwn(owner, partName(0), { askedAt: 0, ...(lost ? {} : { items: [...all.values()].filter(({ key }) => keep.has(key)) }) } satisfies Part);
  for (const n of SIZES.keys()) if (n > 0 || !again) await store.dropOwn(owner, partName(n));
  if (!again) for (const name of [WAIT, BATCH]) await store.dropOwn(owner, name);
  return { batchId, removed, left: left.map(({ key, why }) => ({ key, why })), again };
}
