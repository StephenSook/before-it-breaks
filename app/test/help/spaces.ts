import type { AskJira } from '../../src/jira/ask.ts';

// A small pretend Jira that people can write to: spaces with boards, items that are made and deleted, and lists that show
// a new item some time later, each in its own time.

export interface PretendSpace {
  id: string;
  name: string;
  type?: 'software' | 'service_desk' | 'business';
  archived?: boolean;
  /** `none` is a board without a backlog. A number is what the list holds before. */
  boards?: { id: number; name: string; items: number | 'none'; requiresLabel?: string }[];
  rights?: string[];
  /** The kinds of work item. `needs` are fields that only a person can fill in. */
  types?: { id: string; name: string; level?: number; subtask?: boolean; needs?: string[]; lacks?: string[] }[];
}

interface Made {
  id: string;
  key: string;
  space: string;
  at: number;
  fields: Record<string, unknown>;
  by: string;
  /** What a person did to it. */
  touched: { changelog: number; comment: number; worklog: number; attachment: unknown[]; subtasks: unknown[]; issuelinks: unknown[] };
}

type Way = 'old' | 'new' | 'count' | 'search';

export interface Spaces {
  ask: AskJira;
  made: Map<string, Made>;
  log: { method: string; path: string; status: number }[];
  /** How long each way to read takes to show a new item, in milliseconds. */
  late: Record<Way, number>;
  /** Called before each question. It can throw, answer itself, or let it through. */
  before: ((request: { method: string; path: string; body?: string }) => Awaited<ReturnType<AskJira>> | void) | undefined;
  touch(id: string, change: Partial<Made['touched']> & { labels?: string[] }): void;
  /** Who asks now. Jira writes this person down as the creator. */
  who: string;
  /** What Jira's Clone does: the same labels, another id, an empty history, and a link between the two. */
  clone(id: string, change?: { by?: string; summary?: string; linked?: boolean }): string;
}

const json = (status: number, value?: unknown) => ({ status, headers: {}, body: value === undefined ? '' : JSON.stringify(value) });
const TYPES = [{ id: '10009', name: 'Subtask', level: -1, subtask: true }, { id: '10000', name: 'Epic', level: 1 }, { id: '10007', name: 'Aufgabe', level: 0 }];

export function pretendSpaces(spaces: PretendSpace[], clock: () => number): Spaces {
  const made = new Map<string, Made>();
  let next = 1;
  const late: Spaces['late'] = { old: 0, new: 0, count: 0, search: 0 };
  /** Jira writes a time like `2026-12-14T04:20:54.123-0500`. */
  const timeOf = (at: number): string => new Date(at - 5 * 3_600_000).toISOString().replace('Z', '-0500');
  const fieldsOf = ({ fields, touched, by, at }: Made) => {
    const { comment, worklog, attachment, subtasks, issuelinks } = touched;
    return { labels: fields.labels, summary: fields.summary, creator: { accountId: by }, created: timeOf(at), comment: { total: comment }, worklog: { total: worklog }, attachment, subtasks, issuelinks };
  };
  const add = (fields: Made['fields'], space: string, by: string): Made => {
    const id = String(50_000 + next);
    const one: Made = { id, key: `NEW-${next++}`, space, at: clock(), fields, by, touched: { changelog: 0, comment: 0, worklog: 0, attachment: [], subtasks: [], issuelinks: [] } };
    made.set(id, one);
    return one;
  };
  const no = () => json(404, { errorMessages: ['No project could be found.'] });

  const rowsOf = (board: number, way: Way): { id: string; key: string; fields: Made['fields'] }[] | null => {
    const space = spaces.find(({ boards }) => boards?.some(({ id }) => id === board));
    const { items, requiresLabel } = space?.boards?.find(({ id }) => id === board) ?? {};
    if (space === undefined || items === undefined || items === 'none') return null;
    const before = Array.from({ length: items }, (_, n) => ({ id: `9${board}${n}`, key: `OLD-${n + 1}`, fields: { summary: `Old item ${n + 1}` } }));
    return [...before, ...[...made.values()].filter((one) => one.space === space.id && clock() - one.at >= late[way]
      && (!requiresLabel || (one.fields.labels as string[]).includes(requiresLabel)))];
  };

  const answer = (method: string, path: string, body?: string): Awaited<ReturnType<AskJira>> => {
    const [place = '', search = ''] = path.split(/\?(.*)/s);
    const asked = new URLSearchParams(search);
    const parts = place.split('/');
    if (place === '/rest/api/3/myself') return json(200, { accountType: 'atlassian' });
    if (place === '/rest/api/3/mypermissions') {
      const rights = spaces.find(({ id }) => id === asked.get('projectId'))?.rights ?? ['CREATE_ISSUES', 'DELETE_ISSUES'];
      return json(200, { permissions: Object.fromEntries((asked.get('permissions') ?? '').split(',').map((name) => [name, { havePermission: rights.includes(name) }])) });
    }
    if (place.startsWith('/rest/api/3/project/')) {
      const space = spaces.find(({ id }) => id === parts[5]);
      return space ? json(200, { id: space.id, key: 'K', name: space.name, projectTypeKey: space.type ?? 'software', ...(space.archived ? { archived: true } : {}) }) : no();
    }
    if (place.startsWith('/rest/api/3/issue/createmeta/')) {
      const types = spaces.find(({ id }) => id === parts[6])?.types ?? TYPES;
      if (parts[8] === undefined) return json(200, { issueTypes: types.map(({ id, name, level, subtask }) => ({ id, name, subtask: subtask ?? false, ...(level === undefined ? {} : { hierarchyLevel: level }) })) });
      const type = types.find(({ id }) => id === parts[8]);
      const { needs = [], lacks = [] } = (type ?? {}) as { needs?: string[]; lacks?: string[] };
      const usual = [['summary', true, false], ['project', true, false], ['issuetype', true, false], ['reporter', true, false], ['priority', true, true], ['labels', false, false], ['assignee', false, false]] as const;
      const fields = usual.filter(([name]) => !lacks.includes(name)).map(([fieldId, required, hasDefaultValue]) => ({ fieldId, key: fieldId, required, hasDefaultValue }));
      return type ? json(200, { fields: [...fields, ...needs.map((fieldId) => ({ fieldId, key: fieldId, required: true, hasDefaultValue: false }))] }) : no();
    }
    if (place === '/rest/agile/1.0/board') {
      const of = asked.get('projectKeyOrId');
      const values = spaces.filter(({ id }) => of === null || id === of).flatMap(({ id, type, boards }) => (boards ?? []).map((board) => ({ id: board.id, name: board.name, type: 'scrum', location: { projectId: Number(id), projectTypeKey: type ?? 'software' } })));
      return json(200, { startAt: 0, maxResults: 50, total: values.length, isLast: true, values });
    }
    const list = /^\/rest\/(agile|software)\/1\.0\/board\/(\d+)\/backlog(\/approximate-count)?$/.exec(place);
    if (list) {
      let rows = rowsOf(Number(list[2]), list[3] ? 'count' : list[1] === 'agile' ? 'old' : 'new');
      if (!rows) return json(400, { errorMessages: ['Backlogs are not supported on this board'] });
      const label = /^labels = "([^"]+)"$/.exec(asked.get('jql') ?? '')?.[1];
      if (label) rows = rows.filter(row => Array.isArray(row.fields.labels) && row.fields.labels.includes(label));
      if (list[3]) return json(200, { count: rows.length });
      const size = Number(asked.get('maxResults') ?? 50);
      const from = Number(asked.get(list[1] === 'agile' ? 'startAt' : 'nextPageToken') ?? 0);
      const issues = rows.slice(from, from + size).map(({ id, key, fields }) => ({ id, key, fields }));
      if (list[1] === 'agile') return json(200, { startAt: from, maxResults: size, total: rows.length, issues });
      const more = issues.length === size && size > 0;
      return json(200, { issues, isLast: !more, ...(more ? { nextPageToken: String(from + size) } : {}) });
    }
    if (place === '/rest/api/3/search/jql') {
      const label = /labels = "([^"]+)"/.exec(asked.get('jql') ?? '')?.[1];
      const space = /project = (\d+)/.exec(asked.get('jql') ?? '')?.[1];
      return json(200, { issues: [...made.values()].filter((one) => one.space === space && (one.fields.labels as string[]).includes(label ?? '') && clock() - one.at >= late.search).map((one) => ({ id: one.id, key: one.key, fields: fieldsOf(one) })), isLast: true });
    }
    if (place === '/rest/api/3/issue/bulk' && method === 'POST') {
      const { issueUpdates } = JSON.parse(body ?? '{}') as { issueUpdates: { fields: Record<string, unknown> & { project: { id: string } } }[] };
      if (issueUpdates.length > 50) return json(400, { errorMessages: ['Too many.'] });
      const issues = issueUpdates.map(({ fields }) => {
        const { id, key } = add(fields, fields.project.id, out.who);
        return { id, key };
      });
      return json(201, { issues, errors: [] });
    }
    const one = made.get(parts[5] ?? '');
    if (!place.startsWith('/rest/api/3/issue/') || !one) return no();
    if (method === 'DELETE') return made.delete(one.id) ? json(204) : no();
    return json(200, { id: one.id, key: one.key, fields: fieldsOf(one), changelog: { total: one.touched.changelog } });
  };

  const out: Spaces = {
    made,
    late,
    log: [],
    before: undefined,
    who: 'anna',
    clone(id, { by = out.who, summary, linked = true } = {}) {
      const from = made.get(id);
      if (!from) throw new Error(`There is no item ${id}.`);
      const copy = add({ ...from.fields, ...(summary === undefined ? {} : { summary }) }, from.space, by);
      if (linked) for (const one of [from, copy]) one.touched.issuelinks = [...one.touched.issuelinks, { type: { name: 'Cloners' } }];
      return copy.id;
    },
    async ask({ method, path, body }) {
      const said = out.before?.({ method, path, ...(body === undefined ? {} : { body }) }) ?? answer(method, path, body);
      out.log.push({ method, path, status: said.status });
      return said;
    },
    touch(id, { labels, ...change }) {
      const one = made.get(id);
      if (!one) throw new Error(`There is no item ${id}.`);
      Object.assign(one.touched, change);
      if (labels) one.fields.labels = labels;
    },
  };
  return out;
}
