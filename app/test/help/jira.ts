import { mockDoor, type LogEntry, type MockOptions, type Mode } from '../../../tests/mock-jira/index.ts';
import type { AskJira } from '../../src/jira/ask.ts';

// The pretend Jira of the whole repo, with the few calls that only our own code makes: who is signed in, and the boards.

export interface PretendBoard {
  id: number;
  name: string;
  /** Items in the backlog. `none` is a board without a backlog, `closed` one that this person can't open. */
  items: number | 'none' | 'closed';
}

export interface Pretend extends MockOptions {
  boards?: PretendBoard[];
  accountType?: string;
}

const json = (status: number, value: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

/** What Forge throws when the person has not allowed the app, or when the app lacks the permission for a call. */
export function authenticationError(): Error {
  return Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
}

export interface PretendJira {
  ask: AskJira;
  /** Every question that reached Jira. */
  log: (Pick<LogEntry, 'method' | 'path' | 'status'> & { query: string; body?: string })[];
  set(change: MockOptions | Mode): void;
  /** Called before each question. It can throw, change the mode, or answer itself. */
  before: ((request: { method: string; path: string; body?: string }, n: number) => Awaited<ReturnType<AskJira>> | Promise<void> | void) | undefined;
}

export function pretendJira({ boards, accountType = 'atlassian', ...options }: Pretend = {}): PretendJira {
  const door = mockDoor(options);
  const doors = new Map((boards ?? []).map((board) => [String(board.id), typeof board.items === 'number' ? mockDoor({ ...options, items: board.items }) : board.items]));
  const log: PretendJira['log'] = [];

  const answer: AskJira = async (request) => {
    const [place = '', search = ''] = request.path.split(/\?(.*)/s);
    if (place === '/rest/api/3/myself') return json(200, { accountId: 'someone', accountType, emailAddress: 'person@example.invalid', displayName: 'A Person' });
    if (place === '/rest/agile/1.0/board') {
      const startAt = Number(new URLSearchParams(search).get('startAt') ?? 0);
      const all = boards ?? [{ id: 1, name: 'Board one' }];
      const values = all.slice(startAt, startAt + 50).map(({ id, name }) => ({ id, name, type: 'scrum' }));
      return json(200, { startAt, maxResults: 50, total: all.length, isLast: startAt + 50 >= all.length, values });
    }
    const board = /^\/rest\/(?:agile|software)\/1\.0\/board\/(\d+)\//.exec(place)?.[1];
    const own = board === undefined || boards === undefined ? door : (doors.get(board) ?? 'closed');
    if (own === 'closed') return json(404, { errorMessages: ['The requested board cannot be viewed because it either does not exist or you do not have permission to view it.'] });
    if (own === 'none') return json(400, { errorMessages: ['Backlogs are not supported on this board'] });
    return own({ ...request, as: 'user' });
  };

  const jira: PretendJira = {
    log,
    set: door.set,
    before: undefined,
    async ask(request) {
      const said = (await jira.before?.(request, log.length)) ?? (await answer(request));
      const [path = '', query = ''] = request.path.split(/\?(.*)/s);
      log.push({ method: request.method, path, query, status: said.status, ...(request.body === undefined ? {} : { body: request.body }) });
      return said;
    },
  };
  return jira;
}
