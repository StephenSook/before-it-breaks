import { NO_RECEIPT, RECEIPT_GLOBAL_ID, receiptReply } from '../../../web/receipt-reply.ts';
import type { checker } from '../../../web/verify.ts';
import { issue, issueKey } from '../deliver/jira.ts';
import { receiptCheck } from '../deliver/receipt-card.ts';
import type { AskJira } from '../jira/ask.ts';
import { Refusal } from './facts.ts';

type ItemAnswer = {
  known: boolean;
  complete: boolean;
  say: string;
  key?: string;
};

/**
 * The signed receipt on one work item, read from Jira as the person. It runs no new check. A missing or hidden item is
 * never reported as a missing receipt, and only a link signed by one of our keys can give a result.
 */
export async function itemReceipt(ask: AskJira, text: string, check: () => ReturnType<typeof checker> = receiptCheck): Promise<ItemAnswer> {
  const key = text.trim().toUpperCase();
  if (!issueKey.test(key)) throw new Refusal('Send one work item key, like DESIGN-9.');
  const item = await ask({ method: 'GET', path: issue + '/' + key + '?fields=issuetype' });
  if (item.status === 404) return { known: false, complete: true, say: 'I could not find work item ' + key + ', or you cannot open it.' };
  if (item.status !== 200) return { known: false, complete: false, say: 'Could not read work item ' + key + '. Try again.' };
  const links = await ask({ method: 'GET', path: issue + '/' + key + '/remotelink?globalId=' + encodeURIComponent(RECEIPT_GLOBAL_ID) });
  if (links.status === 404) {
    // Jira also answers 404 here when the item was removed or hidden after the first read. Ask once more before saying "no receipt".
    const again = await ask({ method: 'GET', path: issue + '/' + key + '?fields=issuetype' });
    if (again.status === 404) return { known: false, complete: true, say: 'I could not find work item ' + key + ', or you cannot open it.' };
    if (again.status !== 200) return { known: false, complete: false, say: 'Could not read work item ' + key + '. Try again.' };
    return { known: true, complete: true, key, say: 'Work item ' + key + '\n' + NO_RECEIPT };
  }
  if (links.status !== 200) return { known: false, complete: false, say: 'Could not read the receipt on ' + key + '. Try again.' };
  let found: unknown;
  try {
    found = JSON.parse(links.body);
  } catch {
    return { known: false, complete: false, say: 'Could not read the receipt on ' + key + '. Try again.' };
  }
  return { known: true, complete: true, key, say: 'Work item ' + key + '\n' + receiptReply(check(), found) };
}
