import { isDeepStrictEqual } from 'node:util';
import type { Result } from '@bib/contracts';
import type { WorkForm } from './work-calls.ts';
import type { Tools } from '../proof/check.ts';
import { Plain } from '../plain.ts';
import { wantsAccess } from '../jira/ask.ts';

export const issue = '/rest/api/3/issue';
export const issueKey = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;
export const uncertain = 'Could not check. Look in Jira before you try again.';

type CheckSummary = { receipt: string | null; result: Result; proofId: string; at: number };

/** Only a finished check with a signed receipt can set the workflow result. */
export async function writeReceiptProperty(tools: Tools, key: string, summary: CheckSummary | undefined): Promise<string> {
  if (!summary?.receipt) return '';
  const path = issue + '/' + key + '/properties/before-it-breaks-receipt';
  const { result, proofId, at: checkedAt } = summary;
  try {
    const reply = await tools.ask({ method: 'PUT', path, body: JSON.stringify({ result, proofId, checkedAt }) });
    if (reply.status === 200 || reply.status === 201) return '';
  } catch {
    // Jira may have saved the property even if we lost the reply.
  }
  return ' Jira did not confirm the receipt for the workflow.';
}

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

export function spaceDetails({ id, name, key }: { id: string; name: string; key: string }) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(key) ||
      typeof name !== 'string' || !name.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) {
    throw new Plain('We could not read this space. Pick another space.');
  }
  return { id, name, key };
}

export class DifferentFields extends Plain {}

export async function taskType(tools: Tools, projectId: string, due: boolean) {
  const path = issue + '/createmeta/' + projectId + '/issuetypes';
  type Type = { id: string; name: string; untranslatedName?: string; subtask: boolean };
  const { issueTypes } = await read<{ issueTypes: Type[] }>(tools, path);
  const rank = (t: Type) => Number((t.untranslatedName ?? t.name) !== 'Task');
  const choices = issueTypes.filter(t => t.subtask === false && /^\d+$/.test(t.id) && t.name?.trim());
  type Field = { fieldId: string; required?: boolean; hasDefaultValue?: boolean };
  const needed = ['summary', 'description', 'assignee', ...(due ? ['duedate'] : [])];
  for (const type of choices.sort((a, b) => rank(a) - rank(b))) {
    const { fields, total } = await read<{ fields: Field[]; total?: number }>(tools, path + '/' + type.id);
    if (total !== undefined && total > fields.length) continue;
    if (needed.every(name => fields.some(f => f.fieldId === name)) &&
        fields.every(f => !f.required || f.hasDefaultValue || [...needed, 'project', 'issuetype'].includes(f.fieldId))) {
      return type;
    }
  }
  throw new DifferentFields('This space needs different fields. Pick another space.');
}

export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');

export interface Fields {
  project: { id: string };
  issuetype: { id: string };
  summary: string;
  description: WorkForm['description'];
  assignee: { id: string };
  duedate?: string;
}

type Node = { type: string; attrs?: object; marks?: unknown[]; text?: string; content?: Node[] };

// Jira may split adjacent text or assign local ids. Keep block order, every mark and every URL.
function comparable(node: Node): Node {
  const result = { ...node };
  if (node.attrs) {
    const attrs: Record<string, unknown> = { ...node.attrs };
    delete attrs.localId;
    if (node.type === 'orderedList' && attrs.order === 1) delete attrs.order;
    if (node.type === 'tableCell' || node.type === 'tableHeader') {
      for (const key of ['colspan', 'rowspan']) if (attrs[key] === 1) delete attrs[key];
    }
    if (Object.keys(attrs).length) result.attrs = attrs;
    else delete result.attrs;
  }
  if (node.content) {
    const parts: Node[] = [];
    for (const child of node.content) {
      const next = comparable(child);
      const last = parts.at(-1);
      if (last?.type === 'text' && next.type === 'text' && typeof last.text === 'string' && typeof next.text === 'string' &&
          isDeepStrictEqual(last.marks, next.marks) && isDeepStrictEqual(last.attrs, next.attrs)) {
        last.text += next.text;
      } else parts.push(next);
    }
    result.content = parts;
  }
  return result;
}

function sameDescription(actual: Fields['description'], expected: Fields['description']) {
  try {
    return isDeepStrictEqual(comparable(actual), comparable(expected));
  } catch {
    return false;
  }
}

/** What Jira holds for the new item. `inPlace` is true only when Jira answered and the item is in the approved space. */
export async function verify(tools: Tools, key: string, expected: Fields): Promise<{ key: string; say: string; inPlace: boolean }> {
  try {
    const saved = await read<{ key: string; fields: Fields & { assignee: { accountId?: string } | null } }>(
      tools, issue + '/' + key + '?fields=summary,description,project,issuetype,assignee,duedate');
    if (saved.key !== key || !saved.fields) return { key, say: uncertain, inPlace: false };
    const actual = saved.fields;
    const differences = [
      actual.summary !== expected.summary && 'title',
      !sameDescription(actual.description, expected.description) && 'description',
      (actual.assignee?.accountId ?? actual.assignee?.id) !== expected.assignee.id && 'assignee',
      actual.project?.id !== expected.project.id && 'space',
      actual.issuetype?.id !== expected.issuetype.id && 'type',
      (actual.duedate ?? undefined) !== expected.duedate && 'due date',
    ].filter(Boolean);
    return {
      key, say: differences.length ? 'Saved but different: ' + differences.join(', ') + '.' : 'Saved as approved.',
      inPlace: !differences.includes('space'),
    };
  } catch (error) {
    if (wantsAccess(error)) throw error;
    return { key, say: uncertain, inPlace: false };
  }
}
