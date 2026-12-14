// The work item before it is made, as the document that goes to Jira. The page draws only what it knows. Anything
// else is no form, and then the page shows the plain text of the preview, so no word of the item is ever left out.
import type { Block, Inline, Paragraph, WorkForm } from '../../app/src/deliver/work-calls.ts';

export type { Block, Inline, Paragraph, WorkForm };

type Node = Record<string, unknown>;

const node = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = <T>(value: unknown, each: (one: unknown) => one is T): value is T[] => Array.isArray(value) && value.every(each);
const only = (value: Node, names: string[]): boolean => Object.keys(value).every((name) => names.includes(name));

/** An address that the page may open: a plain https address and nothing else. */
export const opens = (url: unknown): url is string => typeof url === 'string' && /^https:\/\/[^\s<>"'\\]+$/.test(url);

function inline(value: unknown): value is Inline {
  if (!node(value)) return false;
  if (value.type === 'inlineCard') return only(value, ['type', 'attrs']) && node(value.attrs) && typeof value.attrs.url === 'string';
  if (value.type !== 'text' || typeof value.text !== 'string' || !only(value, ['type', 'text', 'marks'])) return false;
  if (value.marks === undefined) return true;
  if (!Array.isArray(value.marks) || value.marks.length !== 1 || !node(value.marks[0])) return false;
  const [mark] = value.marks as [Node];
  return mark.type === 'code' || (mark.type === 'link' && node(mark.attrs) && typeof mark.attrs.href === 'string');
}

const paragraph = (value: unknown): value is Paragraph => node(value) && value.type === 'paragraph' && list(value.content, inline);

function block(value: unknown): value is Block {
  if (!node(value)) return false;
  if (value.type === 'paragraph') return paragraph(value);
  if (value.type === 'heading') return list(value.content, inline);
  if (value.type === 'expand') return node(value.attrs) && typeof value.attrs.title === 'string' && list(value.content, paragraph);
  if (value.type === 'orderedList') return list(value.content, (item): item is { type: 'listItem'; content: Paragraph[] } => node(item) && item.type === 'listItem' && list(item.content, paragraph));
  if (value.type !== 'table') return false;
  const cell = (one: unknown): one is Node => node(one) && (one.type === 'tableHeader' || one.type === 'tableCell') && list(one.content, paragraph);
  return list(value.content, (row): row is Node => node(row) && row.type === 'tableRow' && list(row.content, cell));
}

/** The form that came with a proposal, when every part of it is one that the page can draw. Null for anything else. */
export function formOf(value: unknown): WorkForm | null {
  if (!node(value) || typeof value.title !== 'string' || typeof value.destination !== 'string') return null;
  if (value.warning !== null && typeof value.warning !== 'string') return null;
  const doc = value.description;
  if (!node(doc) || doc.type !== 'doc' || !list(doc.content, block)) return null;
  return value as unknown as WorkForm;
}

/** The text of a cell: every paragraph in it, one after the other. */
const cellText = (cell: { content: Paragraph[] }): string =>
  cell.content.map(({ content }) => content.map((part) => (part.type === 'inlineCard' ? part.attrs.url : part.text)).join('')).join(' ');

/**
 * A table of names over one row of values, as the pairs it holds: the four answers of a check. Null for any other
 * table, which is then drawn as a plain table.
 */
export function pairsOf(table: Extract<Block, { type: 'table' }>): { name: string; value: string }[] | null {
  const [names, values, ...more] = table.content;
  if (!names || !values || more.length > 0 || names.content.length !== values.content.length) return null;
  if (names.content.some(({ type }) => type !== 'tableHeader') || values.content.some(({ type }) => type !== 'tableCell')) return null;
  return names.content.map((name, n) => ({ name: cellText(name), value: cellText(values.content[n] as { content: Paragraph[] }) }));
}
