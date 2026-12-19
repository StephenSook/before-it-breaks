import { DifferentFields, spaceDetails, taskType } from '../deliver/jira.ts';
import { Plain } from '../plain.ts';
import type { Person, Tools } from '../proof/check.ts';
import { asInput, atTheEdge, spaceAskIn } from './edge.ts';

// Ask as the person. They see only their own spaces.

type Row = Parameters<typeof spaceDetails>[0] & { projectTypeKey?: unknown };
export type WorkSpace = ReturnType<typeof spaceDetails>;

const SEARCH = '/rest/api/3/project/search?action=create';

/** The spaces of one answer of Jira's search, at most 50, each checked before it goes to the page. */
async function spacesAt(tools: Tools, query: string): Promise<{ space: WorkSpace; desk: boolean }[] | null> {
  const answer = await tools.ask({ method: 'GET', path: SEARCH.replace('?', `?maxResults=${query.startsWith('id=') ? 1 : 50}&`) + (query === '' ? '' : `&${query}`) });
  if (answer.status !== 200) return null;
  const { values } = JSON.parse(answer.body) as { values?: unknown };
  if (!Array.isArray(values)) return null;
  return (values as Row[]).slice(0, 50).map((row) => ({ space: spaceDetails(row), desk: row.projectTypeKey === 'service_desk' }));
}

/** How many other spaces we check, in Jira's order, when the board space can't take the work item. Each is a few reads. */
export const MOST_TRIED = 4;

/** True when the space can take the work item, false when Jira rules it out, null when a read failed. */
async function fits(tools: Tools, space: WorkSpace, dated: boolean): Promise<boolean | null> {
  try {
    await taskType(tools, space.id, dated);
    return true;
  } catch (error) {
    return error instanceof DifferentFields ? false : null;
  }
}

/** The first of the next few spaces, not service desks, that can take the work item. Null when none of them can. */
async function nextFit(tools: Tools, skip: string, dated: boolean): Promise<WorkSpace | null> {
  const found = await spacesAt(tools, '');
  const tried = (found ?? []).filter(({ desk, space }) => !desk && space.id !== skip).slice(0, MOST_TRIED);
  for (const [index, { space }] of tried.entries()) {
    const fit = await fits(tools, space, dated);
    // An unchecked space is never offered in place of the board's own.
    if (fit !== false) {
      tools.log({ step: 'home-next', tried: index + 1, found: fit === true });
      return fit ? space : null;
    }
  }
  tools.log({ step: 'home-next', tried: tried.length, found: false });
  return null;
}

/**
 * Offer the board space unless Jira rules it out. A dated work item has a due date, so then the space must take one.
 * When it is ruled out, offer the first of the next few spaces that can take it. Creation checks the fields again with
 * the actual due date.
 */
async function homeOf(tools: Tools, boardId: string, dated: boolean): Promise<WorkSpace | null> {
  const answer = await tools.ask({ method: 'GET', path: `/rest/agile/1.0/board/${boardId}` });
  if (answer.status !== 200) return null;
  const projectId = (JSON.parse(answer.body) as { location?: { projectId?: unknown } }).location?.projectId;
  if (typeof projectId !== 'number' || !Number.isSafeInteger(projectId) || projectId < 1) return null;
  const found = await spacesAt(tools, `id=${projectId}`);
  const home = found?.find(({ space }) => space.id === String(projectId))?.space;
  if (!home) return null;
  // A failed read tells us nothing about the fields, so the board space stays.
  if (await fits(tools, home, dated) !== false) return home;
  tools.log({ step: 'home', fit: false });
  return nextFit(tools, home.id, dated);
}

export function makeSpaceCalls({ tools: make }: { tools: () => Tools }) {
  return {
    /**
     * With `boardId`: the space of that board, or when it can't take the item, the next space that can, and no list.
     * With `search`: the spaces that take a work item from this
     * person, as Jira orders them, with every service desk after the others. It only reads.
     */
    workSpaces: (person: () => Person, input: unknown): Promise<{ home: WorkSpace | null; spaces: WorkSpace[] }> => {
      const tools = make();
      return atTheEdge(async () => {
        const given = asInput(input);
        const asked = spaceAskIn(given);
        if (!person().site) throw new Plain('Open the page on your Jira site.');
        if ('boardId' in asked) return { home: await homeOf(tools, asked.boardId, asked.dated), spaces: [] };
        const found = await spacesAt(tools, asked.search === '' ? '' : `query=${encodeURIComponent(asked.search)}`);
        if (found === null) throw new Plain('Could not read the spaces. Try again.');
        const order = [...found.filter(({ desk }) => !desk), ...found.filter(({ desk }) => desk)];
        tools.log({ step: 'spaces', found: found.length, desks: found.filter(({ desk }) => desk).length });
        return { home: null, spaces: order.map(({ space }) => space) };
      }, tools.log);
    },
  };
}
