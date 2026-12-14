import { isDeepStrictEqual } from 'node:util';
import type { Tools } from '../proof/check.ts';
import { Plain } from '../plain.ts';
import { wantsAccess } from '../jira/ask.ts';

export const issue = '/rest/api/3/issue';
export const issueKey = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;
export const uncertain = 'Could not check. Look in Jira before you try again.';

export const refusedCreate: Readonly<Partial<Record<number, string>>> = {
  400: 'Jira did not take it. Pick another space.',
  401: 'Jira needs you to sign in again.',
  403: 'Jira did not let you create work here. Pick another space.',
  404: 'Jira could not find this space or work type. Pick another space.',
  413: 'Jira says this work item is too large.',
  429: 'Jira asked us to slow down. Wait a minute and try again.',
};

export async function read<T>(tools: Tools, path: string): Promise<T> {
  const answer = await tools.ask({ method: 'GET', path });
  if (answer.status !== 200) throw new Plain('Could not check. Check your access in Jira.');
  return JSON.parse(answer.body) as T;
}

export async function taskType(tools: Tools, projectId: string, due: boolean) {
  const path = issue + '/createmeta/' + projectId + '/issuetypes';
  type Type = { id: string; name: string; subtask: boolean };
  const { issueTypes } = await read<{ issueTypes: Type[] }>(tools, path);
  const task = issueTypes.find(t => !t.subtask && t.name === 'Task' && /^\d+$/.test(t.id));
  if (!task) throw new Plain('Pick a space where you can create a Task.');
  type Field = { fieldId: string; required?: boolean; hasDefaultValue?: boolean };
  const { fields } = await read<{ fields: Field[] }>(tools, path + '/' + task.id);
  const needed = ['summary', 'description', 'assignee', ...(due ? ['duedate'] : [])];
  if (needed.some(name => !fields.some(f => f.fieldId === name)) ||
      fields.some(f => f.required && !f.hasDefaultValue && ![...needed, 'project', 'issuetype'].includes(f.fieldId))) {
    throw new Plain('This space needs different fields. Pick another space.');
  }
  return task.id;
}

export function contentOf(lines: string[]) {
  return { type: 'doc', version: 1, content: lines.flatMap(line => line.split('\n')).filter(Boolean).map(text => ({
    type: 'paragraph', content: [{ type: 'text', text, ...(/^https:\/\//.test(text) ? { marks: [{ type: 'link', attrs: { href: text } }] } : {}) }],
  })) };
}

export interface Fields {
  project: { id: string };
  issuetype: { id: string };
  summary: string;
  description: ReturnType<typeof contentOf>;
  assignee: { id: string };
  duedate?: string;
}

export async function verify(tools: Tools, key: string, expected: Fields) {
  try {
    const saved = await read<{ key: string; fields: Fields & { assignee: { accountId?: string } | null } }>(
      tools, issue + '/' + key + '?fields=summary,description,project,issuetype,assignee,duedate');
    if (saved.key !== key || !saved.fields) return { key, say: uncertain };
    const actual = saved.fields;
    const differences = [
      actual.summary !== expected.summary && 'title',
      !isDeepStrictEqual(actual.description, expected.description) && 'description',
      (actual.assignee?.accountId ?? actual.assignee?.id) !== expected.assignee.id && 'assignee',
      actual.project?.id !== expected.project.id && 'space',
      actual.issuetype?.id !== expected.issuetype.id && 'type',
      (actual.duedate ?? undefined) !== expected.duedate && 'due date',
    ].filter(Boolean);
    return { key, say: differences.length ? 'Saved but different: ' + differences.join(', ') + '.' : 'Saved as approved.' };
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return { key, say: uncertain };
  }
}
