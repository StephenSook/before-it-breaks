import { UNKNOWN_FUNCTION, type BestInput, type CallFacts, type Entry, type EntryPoint } from '@bib/contracts';
import { requireCurrentFactory } from '../proof/factory.ts';
import { costOf, pageOf, START_LIMIT, type ReadPlan } from '../proof/budget.ts';
import { requireJiraProof } from '../proof/engine.ts';
import { errorOf, sizeWithStatus } from '../proof/size.ts';
import { RESTRICTED, isRestricted } from './restricted.ts';
import { Plain } from '../plain.ts';
import { wantsAccess } from './ask.ts';
import { askPatiently, type GuardInput } from './door.ts';

// Picks what to ask about: the largest list that is longer than one page and that a check can still pay for. It starts
// from the boards that this person can open, because many projects have none.

type Tools = Pick<GuardInput, 'ask' | 'clock' | 'wait'> & { log?: (line: Record<string, string | number | boolean>) => void };

/** This call from the page has 10 seconds. */
const PICK_MS = 8_000;
const AT_ONCE = 5;
const MOST_BOARDS = 200;
export const UNKNOWN_INPUT = 'We can not choose what to ask for this function. It needs inputs that only you know.';

/** A saved scan can outlive the finder that produced its argument list. */
export function requireCallable(entry: EntryPoint, facts: CallFacts) {
  if (entry.nonModule) throw new Plain(UNKNOWN_FUNCTION);
  if (entry.factory && facts.params.startAt.kind === 'from-caller') throw new Plain(UNKNOWN_INPUT);
  requireCurrentFactory(entry);
}

export type Picked = BestInput & {
  /** Boards that have no list like this one, or that this person can't open. Not an error. */
  passedOver: number;
  /** Boards or sprints that we did not get to in time. */
  notAsked: number;
  /** How much of the site the search covered, when it did not cover all of it. */
  searchNote?: string;
  /** The search ran out of time, so a second try can reach more. A fixed limit never gets one. */
  searchAgain?: boolean;
};

interface Choice {
  id: string;
  label: string;
}

const readList = (body: string): { values: Record<string, unknown>[]; isLast: boolean; complete: boolean } => {
  try {
    const { values, isLast } = JSON.parse(body) as { values?: unknown; isLast?: unknown };
    if (Array.isArray(values) && values.every(row => row && typeof row === 'object')) {
      return { values, isLast: isLast !== false, complete: isLast === true };
    }
  } catch { /* An unreadable page leaves the list incomplete. */ }
  return { values: [], isLast: true, complete: false };
};

/**
 * Every row of a list that Jira gives in pages by `startAt`. A list that fails gives what came before.
 * `capped` says the list stopped at `most` rows, so asking again gives the same rows.
 */
async function rowsOf(tools: Tools, path: string, endsAt: number, most: number): Promise<{ rows: Record<string, unknown>[]; status: number; error?: string; complete: boolean; capped: boolean }> {
  const rows: Record<string, unknown>[] = [];
  for (;;) {
    const { answer } = await askPatiently({ method: 'GET', path: `${path}${path.includes('?') ? '&' : '?'}startAt=${rows.length}&maxResults=50` }, { ...tools, endsAt });
    if (answer.status !== 200) return { rows, status: answer.status, error: errorOf(answer.body), complete: false, capped: false };
    const { values, isLast, complete } = readList(answer.body);
    if (rows.length + values.length > most) return { rows: rows.concat(values.slice(0, most - rows.length)), status: 200, complete: false, capped: true };
    rows.push(...values);
    if (isLast || values.length === 0 || rows.length >= most || tools.clock() >= endsAt) {
      return { rows, status: 200, complete, capped: !isLast && values.length > 0 && rows.length >= most };
    }
  }
}

const idOf = ({ id }: Record<string, unknown>): string | null => (typeof id === 'number' || typeof id === 'string' ? String(id) : null);
const nameOf = ({ name }: Record<string, unknown>): string => (typeof name === 'string' ? name.slice(0, 80) : '');

export async function projectBoardIds(tools: Tools, projectId: string, endsAt: number) {
  const { rows, complete } = await rowsOf(tools, `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectId)}`, endsAt, MOST_BOARDS);
  const ids = rows.map(idOf).filter(id => id !== null);
  return { ids, complete: complete && ids.length === rows.length && ids.length > 0 };
}

interface Choices {
  all: Choice[];
  complete: boolean;
  checked?: number;
  /** Time ran out, or Jira failed a page. */
  late?: boolean;
  /** The fixed limits the search reached. */
  boardsCapped?: boolean;
  sprintsCapped?: boolean;
}

async function choices(tools: Tools, kind: 'board' | 'sprint' | 'jql', endsAt: number): Promise<Choices> {
  if (kind === 'jql') return { all: [{ id: 'created >= "2000-01-01"', label: 'Every item you can see' }], complete: true };
  const { rows, status, error, complete, capped } = await rowsOf(tools, '/rest/agile/1.0/board', endsAt, MOST_BOARDS);
  if (rows.length === 0 && isRestricted(status, error ?? '')) throw new Plain(RESTRICTED);
  if (rows.length === 0 && status !== 200) throw new Plain(status === 429 ? 'Jira is busy. Try again in a minute.' : 'Jira did not give us the list of your boards. Try again.');
  const boards = rows.flatMap((row) => (idOf(row) === null ? [] : [{ id: idOf(row) as string, label: nameOf(row) }]));
  let whole = complete && boards.length === rows.length;
  let late = !complete && !capped;
  if (kind === 'board') return { all: boards, complete: whole, late, boardsCapped: capped };
  let checked = 0;
  let sprintsCapped = false;
  const sprints = new Map<string, Choice>();
  for (const board of boards) {
    if (tools.clock() >= endsAt - PICK_MS / 2) { late = true; break; }
    const found = await rowsOf(tools, `/rest/agile/1.0/board/${encodeURIComponent(board.id)}/sprint?state=active,closed`, endsAt, 50);
    checked++;
    if (!found.complete || found.rows.some(row => idOf(row) === null)) whole = false;
    if (!found.complete && !found.capped) late = true;
    if (found.capped) sprintsCapped = true;
    for (const row of found.rows) if (idOf(row) !== null) sprints.set(idOf(row) as string, { id: idOf(row) as string, label: nameOf(row) });
  }
  return { all: [...sprints.values()], complete: whole && checked === boards.length, checked, late, boardsCapped: capped, sprintsCapped };
}

/** A requested board may be beyond the first 200. Never substitute a different board. */
async function oneBoard(tools: Tools, id: string, endsAt: number): Promise<Choice> {
  const { answer } = await askPatiently({ method: 'GET', path: '/rest/agile/1.0/board/' + encodeURIComponent(id) }, { ...tools, endsAt });
  if (answer.status === 429) throw new Plain('Jira is busy. Try again in a minute.');
  if (answer.status !== 200) throw new Plain('We could not open that board.');
  const row = JSON.parse(answer.body) as Record<string, unknown>;
  if (idOf(row) !== id || !nameOf(row)) throw new Plain('We could not read that board.');
  return { id, label: nameOf(row) };
}

export async function bestInput(tools: Tools, known: Entry, facts: CallFacts, entry: EntryPoint, repair: ReadPlan, boardId?: string): Promise<Picked> {
  requireJiraProof(facts);
  requireCallable(entry, facts);
  const endsAt = tools.clock() + PICK_MS;
  const kinds = entry.params.map(({ kind }) => kind);
  // No input to select. The code supplies the whole query. Only the walk can tell us the size.
  if (facts.alreadyMoved && kinds.length === 0 && entry.exported) {
    return { args: [], label: 'The list in your code', items: 0, pointsEstimate: costOf(facts, repair, 0).points, passedOver: 0, notAsked: 0 };
  }
  const kind = kinds.length === 1 && (kinds[0] === 'board' || kinds[0] === 'sprint' || kinds[0] === 'jql') ? kinds[0] : null;
  if (kind === null) throw new Plain(UNKNOWN_INPUT);

  const { all, complete, checked, late = false, boardsCapped = false, sprintsCapped = false }: Choices = boardId === undefined
    ? await choices(tools, kind, endsAt) : { all: [await oneBoard(tools, boardId, endsAt)], complete: true, checked: 1 };
  const sized: (Choice & { items: number })[] = [];
  let passedOver = 0;
  let asked = 0;
  // Why lists could not be sized: Jira's status and the start of its error text, never a name.
  const failed: string[] = [];
  let moving = false;
  let retry = false;
  for (let at = 0; at < all.length && tools.clock() < endsAt; at += AT_ONCE) {
    const some = all.slice(at, at + AT_ONCE);
    asked += some.length;
    const answers = await Promise.all(some.map(async (one) => {
      try {
        return await sizeWithStatus(tools, known, facts, entry, [one.id]);
      } catch (error) {
        // Keep access requests and the hourly limit. A lost reply has no Jira status.
        if (wantsAccess(error) || error instanceof Plain) throw error;
        return { count: null, status: 0, error: '' };
      }
    }));
    for (const [n, { count, status, error }] of answers.entries()) {
      if (count !== null) {
        sized.push({ ...(some[n] as Choice), items: count });
        continue;
      }
      passedOver++;
      failed.push(`${status}${error ? ' ' + error : ''}`);
      if (isRestricted(status, error)) moving = true;
      // A board without a backlog says 400. A closed board says 403 or 404.
      else if (![400, 403, 404].includes(status)) retry = true;
    }
  }

  const searchAgain = kind !== 'jql' && (late || asked < all.length);
  let searchNote: string | undefined;
  if (searchAgain || (kind !== 'jql' && !complete)) {
    const boards = checked ?? asked;
    const limit = boardsCapped && !searchAgain ? 'only the first ' : '';
    const listed = `${limit}${boards} ${boards === 1 ? 'board' : 'boards'}`;
    searchNote = kind === 'sprint'
      ? `We looked for sprints on ${listed}. We checked the size of ${asked} ${asked === 1 ? 'sprint' : 'sprints'}.`
      : `We checked ${listed}.`;
    if (sprintsCapped) searchNote += ' We looked at up to 50 sprints per board.';
    if (searchAgain) searchNote += ' The search stopped early. Try again.';
    else if (!boardsCapped && !sprintsCapped) searchNote += ' The list was incomplete.';
  }
  const rest = { passedOver, notAsked: all.length - asked, ...(searchNote && { searchNote }), ...(searchAgain && { searchAgain }) };
  const none = (why: 'empty-site' | 'one-page' | 'too-big' | 'too-slow'): Picked => {
    if (searchAgain && searchNote) throw new Plain(searchNote);
    return { none: why, ...rest };
  };
  // A small approximate count must not decide whether the moved code is correct.
  const long = sized.filter(({ items }) => facts.alreadyMoved || items > pageOf(facts));
  if (all.length > 0 && long.length === 0) {
    if (sized.length === 0) tools.log?.({ step: 'pick-sizes', lists: all.length, failed: failed.slice(0, 5).join(' | ') });
    if (moving) throw new Plain(RESTRICTED);
    if (retry || asked === 0) throw new Plain(searchAgain && searchNote ? searchNote : 'We could not get the size of any of these lists. Try again.');
  }
  if (sized.length === 0 || (!facts.alreadyMoved && sized.every(({ items }) => items === 0))) return none('empty-site');
  if (long.length === 0) return { ...none('one-page'), largest: Math.max(...sized.map(one => one.items)) };
  const affordable = long
    .map((one) => ({ ...one, cost: costOf(facts, repair, one.items) }))
    .filter(({ cost }) => cost.points <= START_LIMIT);
  if (!affordable.length) return none('too-big');
  const fits = affordable
    .filter(({ cost }) => !cost.tooSlow)
    .sort((a, b) => b.items - a.items || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const best = fits[0];
  if (!best) return none('too-slow');
  return { args: [best.id], label: best.label, items: best.items, pointsEstimate: best.cost.points, ...rest };
}
