import { CHECKER_URL, MAX_RECEIPT_LENGTH, type Entry, type PullRequest, type Result } from '@bib/contracts';
import { Plain } from '../plain.ts';
import { oneLine } from './jira.ts';
import { describeRevision, type Revision } from './patch.ts';
import type { Block, Inline, Paragraph, WorkForm } from './work-calls.ts';

interface Check {
  summary: { result: Result; word: string; scope: 'code' | 'call'; at: number; receipt: string | null; cautions: string[] };
  row: string[];
  approximate: boolean;
}

interface Finding {
  entry: Entry;
  moved?: Entry['replacement'];
  file: string;
  line: number;
  addsPermission: boolean;
  binding: { revision: Revision; agent?: { proposedBy: string; read: string } };
  check?: Check;
  refusal?: string;
  notice?: string;
  approximate?: boolean;
  pull?: string;
  pullRequest?: PullRequest;
  repository?: string;
  panel: boolean;
}

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const day = (time: number, month: 'short' | 'long' = 'short') =>
  new Date(time).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month, year: 'numeric' });

const text = (value: string): Inline => ({ type: 'text', text: oneLine(value) });
const link = (label: string, href: string): Inline =>
  ({ type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] });
const paragraph = (...parts: (string | Inline)[]): Paragraph =>
  ({ type: 'paragraph', content: parts.map(part => typeof part === 'string' ? text(part) : part) });

export function receiptLink(url: string, pullRequest?: PullRequest): Inline {
  if (!url.startsWith(CHECKER_URL)) return text(url);
  const token = url.slice(CHECKER_URL.length);
  if (token.length <= (pullRequest ? MAX_RECEIPT_LENGTH : 534) && /^[\w-]{390,}$/.test(token)) return { type: 'inlineCard', attrs: { url } };
  return /^[\w-]{535,540}$/.test(token) ? link('Open the receipt', url) : text(url);
}

const pullLabel = "The pull request's version";
const product = (entry: Entry) => entry.path.startsWith('/wiki/') ? 'Confluence' : 'Jira';

function outcome({ check, pullRequest, notice }: Finding) {
  if (notice) return notice;
  if (!check) return 'Nothing was checked.';
  const { result, scope } = check.summary;
  if (result === 'NOT PROVEN') return 'We could not confirm that the answers match on this Jira.';
  const subject = pullRequest ? pullLabel : scope === 'call' ? 'The new call' : 'The repaired code';
  return subject + (result === 'SAME' ? ' gives the same answer' : ' gives a different answer') + ' on this Jira.';
}

function table(row: string[], pullRequest?: PullRequest): Block {
  const labels = ['App today', 'New address without a repair', pullRequest ? pullLabel : 'Repaired', 'Counted one by one'];
  return {
    type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: [labels, row].map((values, index) => ({
      type: 'tableRow', content: values.map(value => ({
        type: index === 0 ? 'tableHeader' : 'tableCell', content: [paragraph(value)],
      })),
    })),
  };
}

function actions({ entry, check, panel, refusal, pull, pullRequest, binding }: Finding): Block {
  const steps: Paragraph[] = [];
  const close = panel ? 'close this item from the panel.' : 'close this item in Jira.';
  if (product(entry) === 'Confluence') {
    steps.push(paragraph('Review the call in your code.'),
      paragraph('Test the repair on your Confluence site before you ship it.'),
      paragraph('After you ship the repair, ' + close));
  } else if (pullRequest) {
    steps.push(paragraph('Review the checked commit in the pull request.'),
      paragraph(check?.summary.result === 'SAME' ? 'Check again if the pull request changes.' : 'Check the pull request on Jira until the answers match.'),
      paragraph('After you ship this version, ' + close));
  } else if (!check) {
    steps.push(paragraph(binding.agent ? 'Find the reported call in your code.' : 'Review the call in your code.'),
      paragraph(refusal ? 'Choose another repair and check it on this Jira.' : 'Run a check on this Jira before you ship a repair.'),
      paragraph('After you ship the repair, ' + close));
  } else if (check.summary.result !== 'SAME') {
    steps.push(paragraph(check.summary.result === 'DIFFERENT' ? 'Find why the answers differ.' : 'Review the check in Before It Breaks.'),
      paragraph('Check the repair again. Wait for matching answers before you ship it.'),
      paragraph('After you ship the repair, ' + close));
  } else {
    steps.push(pull && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(pull)
      ? paragraph('Review the pull request ', { type: 'inlineCard', attrs: { url: pull } }, ' or apply the patch from Before It Breaks.')
      : paragraph('Download the patch from Before It Breaks and apply it.'));
    steps.push(paragraph(check.summary.scope === 'call' ? 'Test your code before you ship the repair.' : 'Ship it to every version your customers still use.'),
      paragraph('Run a new check, then ' + close));
  }
  return { type: 'orderedList', content: steps.map(step => ({ type: 'listItem', content: [step] })) };
}

function sources({ entry, addsPermission }: Finding): Block {
  const content = entry.dates.map(d => {
    const label = d.source === 'header' ? product(entry) + ' response header' : d.source === 'spec' ? 'API specification' : 'Atlassian changelog';
    const source = /^https:\/\/developer\.atlassian\.com\/[^\s\\]+$/.test(d.url) ? link(label, d.url) : text(label);
    return paragraph(source, ' (read ' + day(Date.parse(d.readAt)) + '). ', d.words || 'No wording available.');
  });
  if (!content.length) content.push(paragraph('No source text available.'));
  if (addsPermission) content.push(paragraph('Due today because this repair adds a permission.'));
  return { type: 'expand', attrs: { title: 'Where the date comes from' }, content };
}

function limits(data: Finding, fullPath?: string): Block {
  const { binding: { agent, revision }, check, repository, refusal, pullRequest } = data;
  const content: Paragraph[] = [];
  if (fullPath) content.push(paragraph(fullPath));
  if (agent) {
    content.push(paragraph('Proposed through ' + agent.proposedBy + ' for the assignee.'),
      paragraph('Reported reads: ' + agent.read + '.'),
      paragraph('NOT PROVEN. Only call facts supplied. No patch or receipt.'),
      paragraph('See the Before It Breaks panel for the person and time of approval.'));
  } else {
    const summary = check?.summary;
    const status = summary ? summary.word + ' on ' + day(summary.at) + ' UTC for ' : 'NOT PROVEN. No finished check for ';
    const checked = pullRequest
      ? `pull request #${pullRequest.url.split('/').pop()} at ${pullRequest.headSha.slice(0, 8)}, against base ${revision.name.slice(0, 8)}`
      : describeRevision(revision);
    content.push(paragraph(status + checked + '.'));
    if (summary?.scope === 'call') content.push(paragraph('Only the call was checked. Your code was not run.'));
    if (check?.approximate || data.approximate) content.push(paragraph('The Jira count is approximate.'));
    content.push(paragraph('We did not run a type check.'));
    if (summary?.cautions.includes('asked-as-you-not-as-the-app')) {
      content.push(paragraph('Asked as you: ' + summary.word + '. Asked as the app: NOT PROVEN.'));
    } else if (check && check.row.slice(0, 3).some(value => value !== 'not checked' && value !== 'read failed')) {
      content.push(paragraph('We asked Jira as you. We did not ask as the app.'));
    }
    if (data.addsPermission) content.push(paragraph("Each site's admin must approve the new permission. Sites keep the old code until then unless you use Rolling Releases."));
    if (refusal) content.push(paragraph(refusal));
    if (repository && /^https:\/\/(?:github\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+$/.test(repository)) {
      content.push(paragraph(link('Open the repository', repository)));
    }
  }
  return { type: 'expand', attrs: { title: 'What we did not check' }, content };
}

// Only these GET routes have answers in the two December recordings.
const recordedReads = new Set([
  'GET /wiki/rest/api/content/{id}',
  'GET /wiki/rest/api/space/{spaceKey}',
  'GET /wiki/rest/api/content',
]);

export function itemDocument(data: Finding, now: number) {
  const { entry, check, moved } = data;
  const date = moved ? null : entry.planFor;
  const time = date ? Date.parse(date) : NaN;
  const dated = Number.isFinite(time) && iso(time) === date;
  // Like the scan page, count the removal day from midnight UTC.
  const overdue = dated && now >= time;
  const week = 7 * 86_400_000;
  const due = data.addsPermission ? iso(now) : dated ? iso(Math.max(now, time - week)) : undefined;
  const prefix = moved ? 'Fix paging for a Jira call that already moved ('
    : overdue ? 'Replace a ' + product(entry) + ' call past its removal date ('
    : 'Replace a ' + product(entry) + ' call that ' + (dated ? 'stops on ' + day(time) : 'Atlassian is retiring') + ' (';
  const path = oneLine(data.file) + ':' + data.line;
  const long = prefix.length + path.length + 1 > 255;
  const short = long ? '...' + path.slice(-(255 - prefix.length - 4)).replace(/^[\uDC00-\uDFFF]/, '') : path;
  const title = prefix + short + ')';
  const address = moved ?? entry;
  const method: Inline = { type: 'text', text: oneLine(address.method + ' ' + address.path), marks: [{ type: 'code' }] };
  const content: Block[] = [moved
    ? paragraph('This call already moved to ', method, '. Use nextPageToken instead of startAt for paging. ' + outcome(data))
    : overdue ? paragraph("Atlassian's removal date has passed (" + day(time, 'long') + '). ', method,
      (recordedReads.has(entry.id) ? ' still answered when we recorded it on our test site.' : ' needs review.') + ' ' + outcome(data))
    : paragraph(dated ? 'Atlassian stops ' : 'Atlassian is retiring ', method,
      (dated ? ' on ' + day(time, 'long') : '') + '. ' + outcome(data))];
  if (data.pullRequest) {
    const { url, headSha } = data.pullRequest;
    content.push(paragraph(link('Pull request #' + url.split('/').pop(), url), ' at ' + headSha));
  }
  if (check) {
    content.push(table(check.row, data.pullRequest));
    const url = check.summary.receipt;
    content.push(url ? paragraph('Receipt ', receiptLink(url, data.pullRequest)) : paragraph('No receipt available.'));
  }
  content.push({ type: 'heading', attrs: { level: 3 }, content: [text('Do this')] }, actions(data));
  if (!moved) content.push(sources(data));
  content.push(limits(data, long ? path : undefined));
  const description: WorkForm['description'] = { type: 'doc', version: 1, content };
  if (JSON.stringify(description).length > 32_767) throw new Plain('This description is too long for Jira.');
  return { title, description, due };
}

function inline(parts: Inline[]) {
  return parts.map(part => {
    if (part.type === 'inlineCard') return part.attrs.url;
    const mark = part.marks?.[0];
    return mark?.type === 'link' ? part.text + ' (' + mark.attrs.href + ')' : part.text;
  }).join('');
}

export function previewText(form: WorkForm) {
  const lines = form.warning ? [form.warning] : [];
  lines.push(form.destination, form.title);
  for (const block of form.description.content) {
    switch (block.type) {
      case 'paragraph':
      case 'heading': lines.push(inline(block.content)); break;
      case 'table':
        for (const row of block.content) lines.push(row.content.map(cell => inline(cell.content[0]!.content)).join(' | '));
        break;
      case 'orderedList':
        block.content.forEach((item, i) => lines.push((i + 1) + '. ' + inline(item.content[0]!.content)));
        break;
      case 'expand':
        lines.push(block.attrs.title, ...block.content.map(p => inline(p.content)));
        break;
    }
  }
  return lines.join('\n');
}
