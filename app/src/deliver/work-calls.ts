import type { PageCalls } from '@bib/contracts';

// The page renders only this subset of Atlassian Document Format. Text never supplies a link.
export type Inline =
  | { type: 'text'; text: string; marks?: [{ type: 'code' } | { type: 'link'; attrs: { href: string } }] }
  | { type: 'inlineCard'; attrs: { url: string } };

export type Paragraph = { type: 'paragraph'; content: Inline[] };
type Row = { type: 'tableRow'; content: { type: 'tableHeader' | 'tableCell'; content: Paragraph[] }[] };
export type Block =
  | Paragraph
  | { type: 'table'; attrs: { isNumberColumnEnabled: false; layout: 'default' }; content: Row[] }
  | { type: 'heading'; attrs: { level: 3 }; content: Inline[] }
  | { type: 'orderedList'; content: { type: 'listItem'; content: Paragraph[] }[] }
  | { type: 'expand'; attrs: { title: string }; content: Paragraph[] };

export interface WorkForm {
  warning: string | null;
  destination: string;
  /** The space named in the preview. Older previews only have the text. */
  space?: { id: string; key: string; name: string };
  title: string;
  /** The exact document sent to Jira. Render content in order, with both expands initially closed. */
  description: { type: 'doc'; version: 1; content: Block[] };
}

export interface ReceiptItems {
  rows: { key: string; word: string }[];
  /** Unconfirmed or unfinished reads. A work item Jira hid from the person never counts. */
  left: number;
  say?: string;
}

export type WorkCalls = {
  [K in 'proposeWork' | 'reviewWork']: (input: Parameters<PageCalls[K]>[0]) =>
    Promise<Awaited<ReturnType<PageCalls[K]>> & { form: WorkForm }>;
} & {
  receiptItems(input: Record<string, never>): Promise<ReceiptItems>;
};
