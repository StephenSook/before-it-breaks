import { spaceDetails } from '../deliver/jira.ts';
import { Plain } from '../plain.ts';
import type { Person, Tools } from '../proof/check.ts';
import { asInput, atTheEdge, boardIdIn, onlyFieldIn, searchIn } from './edge.ts';

// Where a work item can go. A maker checks a board, so the space of that board is the first answer. The list of all
// spaces is only read when the person asks for another one. Both are asked as the person: they see only their own.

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

/** The space that a board lies in, when this person can make a work item there. Null when we can't tell. */
async function homeOf(tools: Tools, boardId: string): Promise<WorkSpace | null> {
  const answer = await tools.ask({ method: 'GET', path: `/rest/agile/1.0/board/${boardId}` });
  if (answer.status !== 200) return null;
  const projectId = (JSON.parse(answer.body) as { location?: { projectId?: unknown } }).location?.projectId;
  if (typeof projectId !== 'number' || !Number.isSafeInteger(projectId) || projectId < 1) return null;
  const found = await spacesAt(tools, `id=${projectId}`);
  return found?.find(({ space }) => space.id === String(projectId))?.space ?? null;
}

export function makeSpaceCalls({ tools: make }: { tools: () => Tools }) {
  return {
    /**
     * With `boardId`: the space of that board, and no list. With `search`: the spaces that take a work item from this
     * person, as Jira orders them, with every service desk after the others. It only reads.
     */
    workSpaces: (person: () => Person, input: unknown): Promise<{ home: WorkSpace | null; spaces: WorkSpace[] }> => {
      const tools = make();
      return atTheEdge(async () => {
        const given = asInput(input);
        const asked = onlyFieldIn(given, ['search', 'boardId'] as const) === 'boardId' ? { boardId: boardIdIn(given) } : { search: searchIn(given) };
        if (!person().site) throw new Plain('Open the page on your Jira site.');
        if ('boardId' in asked) return { home: await homeOf(tools, asked.boardId), spaces: [] };
        const found = await spacesAt(tools, asked.search === '' ? '' : `query=${encodeURIComponent(asked.search)}`);
        if (found === null) throw new Plain('Could not read the spaces. Try again.');
        const order = [...found.filter(({ desk }) => !desk), ...found.filter(({ desk }) => desk)];
        tools.log({ step: 'spaces', found: found.length, desks: found.filter(({ desk }) => desk).length });
        return { home: null, spaces: order.map(({ space }) => space) };
      }, tools.log);
    },
  };
}
