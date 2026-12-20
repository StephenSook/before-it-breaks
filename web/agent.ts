import { CHECKER_URL, MAX_RECEIPT_LENGTH } from '../packages/contracts/src/index.ts';
import { error, headers, invocation, unauthorized } from './forge.ts';
import { taskIds } from './tasks.ts';
import { approximate, checker, longDay, readReceipt } from './verify.ts';

declare const CHECK_WASM: string;
declare const PUBLIC_KEYS: Record<string, string>;
const module = new WebAssembly.Module(Buffer.from(CHECK_WASM, 'base64'));
const globalId = 'before-it-breaks:receipt';
const missing = 'This work item has no signed Before It Breaks receipt. Open Before It Breaks on it and run the check.';

function receiptText(links: unknown): string {
  const link = (Array.isArray(links) ? links : [links]).find(row => row?.globalId === globalId);
  const url = link?.object?.url;
  if (link?.relationship !== 'Before It Breaks receipt' || typeof url !== 'string' || !url.startsWith(CHECKER_URL)) return missing;
  const receipt = url.slice(CHECKER_URL.length);
  if (receipt.length > MAX_RECEIPT_LENGTH || !/^[A-Za-z0-9_-]+$/.test(receipt)) return missing;

  const check = checker(new WebAssembly.Instance(module), PUBLIC_KEYS);
  const { record, fields } = readReceipt(check, receipt);
  const { word, madeAt, shown, scope, cautions } = record;
  // Rust also says NOT PROVEN for unreadable data. Only a signed result has a date and counts.
  if (!fields || !shown || madeAt === undefined || !['SAME ANSWER', 'DIFFERENT ANSWER', 'NOT PROVEN'].includes(word)) return missing;
  const count = (n: number | null) => n?.toLocaleString('en-US') ?? 'no count';
  const about = approximate(record) && shown.new !== null ? 'about ' : '';
  return [
    word,
    'App today ' + count(shown.old) + '. Repaired ' + about + count(shown.new) + '. Counted one by one ' + count(shown.counted) + '.',
    'Checked on ' + longDay(madeAt) + '.',
    fields.callEnds !== null && 'The call stops on ' + longDay(fields.callEnds) + '.',
    scope === 'call' && 'This check covers one call.',
    cautions.includes('asked-as-you-not-as-the-app') && 'The check used the access of the person who ran it. The result as the app is not proven.',
    word === 'SAME ANSWER' ? 'Apply the patch from Before It Breaks, then move this work item to Done.'
      : 'Open Before It Breaks on this work item and check the fix again.',
    url,
  ].filter(Boolean).join('\n');
}

const KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

// Reads Jira as the person. A 404 comes back as null; any other failure throws.
async function jira(cloud: string, user: string, path: string) {
  const response = await fetch('https://api.atlassian.com/ex/jira/' + cloud + '/rest/api/3/' + path, {
    method: 'GET', headers: { Authorization: 'Bearer ' + user }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  if (response.status !== 200) throw Error();
  return response.json();
}

// Forge documents the signed user ID for UI modules only. Without it, ask Jira whose token this is,
// so a follow-up still opens after the token rotates.
async function accountOf(cloud: string, user: string) {
  try {
    const me = await jira(cloud, user, 'myself');
    return typeof me?.accountId === 'string' && /^[\w:-]{1,128}$/.test(me.accountId) ? me.accountId : undefined;
  } catch {
    return undefined;
  }
}

async function answer(cloud: string, issue: string, user: string) {
  try {
    // Jira answers 404 for a missing item, a hidden item and a missing link alike, so ask about the item first.
    const item = await jira(cloud, user, 'issue/' + issue + '?fields=issuetype');
    if (!item) {
      return { state: 'TASK_STATE_COMPLETED', text: 'I could not find work item ' + issue + ', or you cannot open it. Send the key of a work item you can open.' } as const;
    }
    const key = typeof item.key === 'string' && KEY.test(item.key) ? item.key : issue;
    const links = await jira(cloud, user, 'issue/' + issue + '/remotelink?globalId=' + encodeURIComponent(globalId));
    // Name the item, so a person can see which one was checked.
    return { state: 'TASK_STATE_COMPLETED', text: 'Work item ' + key + '\n' + receiptText(links) } as const;
  } catch {
    return { state: 'TASK_STATE_FAILED', text: 'I could not check this work item. Check your Jira access and try again.' } as const;
  }
}

interface Part {
  text?: string;
  data?: { issue?: { id?: string; fields?: { key?: string } } };
}

function workItem(parts: Part[], previous?: string) {
  // Instructions for an assignment can mention other items. Use only the structured item when there is one.
  const issue = parts.find(part => part?.data?.issue)?.data?.issue;
  if (issue) {
    const key = issue.fields?.key;
    if (typeof key === 'string' && KEY.test(key)) return key;
    return typeof issue.id === 'string' && /^[1-9]\d*$/.test(issue.id) ? issue.id : undefined;
  }
  // Rovo chat sends text only. Read every text part.
  const text = parts.map(part => part?.text).filter((value): value is string => typeof value === 'string').join('\n');
  if (/^[1-9]\d*$/.test(text.trim())) return text.trim();
  const keys = new Set(text.match(/\b[A-Z][A-Z0-9_]*-[1-9]\d*\b/g));
  if (!keys.size) return previous;
  if (keys.size === 1) return [...keys][0];
}

export default {
  async fetch(request: Request) {
    const fit = await invocation(request);
    if (fit instanceof Response) return fit;
    const site = fit.context?.cloudId;
    const cloud = typeof site === 'string' && /^(?:ari:cloud:jira::site\/)?([a-zA-Z0-9_-]+)$/.exec(site)?.[1];
    const user = request.headers.get('x-forge-oauth-user');
    if (!user || !fit.app.installationId || !cloud) return unauthorized();

    let body;
    try {
      body = await request.json();
    } catch {
      return error(null, -32700, 'Parse error', 400);
    }
    const { id, method, params } = body ?? {};
    if (body?.jsonrpc !== '2.0' || (typeof id !== 'string' && typeof id !== 'number') || typeof method !== 'string') {
      return error(null, -32600, 'Invalid request');
    }
    // Every task and chat is bound to one Jira account. If neither Forge nor Jira names the account,
    // read nothing and make no ID, so a passing Jira hiccup can never leave an ID that will not open later.
    const caller = fit.principal || fit.sub || await accountOf(cloud, user);
    if (!caller) return error(id, -32603, 'I could not confirm who you are in Jira. Try again in a moment.');
    const tasks = taskIds(fit.app.installationId, cloud, ['account', caller]);
    if (!tasks) return error(id, -32603, 'The agent is not configured.', 500);
    const result = (result: object) => Response.json({ jsonrpc: '2.0', id, result }, { headers });

    if (method === 'GetTask') {
      if (typeof params?.id !== 'string') return error(id, -32602, 'Invalid params');
      const task = tasks.read(params.id);
      return task ? result(task) : error(id, -32001, 'Task not found', 200, [{
        '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TASK_NOT_FOUND', domain: 'a2a-protocol.org',
        metadata: { taskId: params.id },
      }]);
    }
    if (method !== 'SendMessage') return error(id, -32601, 'Invalid method.');
    const message = params?.message;
    if (message?.role !== 'ROLE_USER' || !Array.isArray(message.parts) || !message.parts.length) {
      return error(id, -32602, 'Invalid params');
    }
    // Jira leaves the context out of a first message. Treat an empty one the same way.
    const context = message.contextId === null || message.contextId === '' ? undefined : message.contextId;
    const prior = typeof context === 'string' ? tasks.readContext(context) : undefined;
    if (context !== undefined && !prior) return error(id, -32602, 'Invalid context');
    const issue = workItem(message.parts, prior?.issue);
    if (!issue) {
      // Record only the shape of a message with no work item, never its words, so a new Jira format can be read.
      const keys = message.parts.map((part: object) => Object.keys(part ?? {}).sort().join('+'));
      const found = message.parts.map((part: Part) => (typeof part?.text === 'string' ? part.text.match(/\b[A-Z][A-Z0-9_]*-[1-9]\d*\b/g)?.length ?? 0 : 0));
      console.info(JSON.stringify({ agent: 'no work item', parts: keys, keysPerPart: found, followUp: !!prior }));
    }
    const contextId = context ?? tasks.context(issue);
    // Every answer ends a task. A follow-up shares the context and gets a new task.
    const reply = issue ? await answer(cloud, issue, user)
      : { state: 'TASK_STATE_REJECTED', text: 'Send one Jira work item key or ID so I can check its receipt.' } as const;
    return result({ task: tasks.finish(contextId, reply) });
  },
};
