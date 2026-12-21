import type { Result } from '@bib/contracts';
import type { PanelResult } from '../deliver/panel.ts';

// The panel and its commit check use Jira's own words: work item, space.

export const LOADING = 'Loading the check';
export const FAILED = 'We got no answer. Reload the work item.';
export const ALLOW = 'Allow access to see the check of this item.';
export const OPEN_PAGE = 'Open Before It Breaks';
export const NO_CHECK = 'No finished check came with this item.';
export const CHECK_GONE = 'We can no longer open the check of this item.';
export const NO_RECEIPT = 'No receipt.';
export const COMMIT_LABEL = 'Commit that shipped';
export const CHECK_BUTTON = 'Check the commit';
export const CLOSE_BUTTON = 'Close this item';
export const WRONG_COMMIT = 'Enter the full commit you shipped.';
export const MISSING_COMMIT = 'We could not find that commit. Check the commit ID and repository.';
export const CHECK_AGAIN = 'We could not verify this change. Run a new check and try again.';
export const PANEL_OLD = 'This panel is out of date. Reload the work item, then check the commit again.';

/** Green only for a proof. Red for a proven difference. Anything else is yellow: look before you ship. */
export const lozengeOf = (result: Result): { text: string; appearance: 'success' | 'removed' | 'moved' } =>
  result === 'SAME' ? { text: 'Same answer', appearance: 'success' }
    : result === 'DIFFERENT' ? { text: 'Different answer', appearance: 'removed' }
      : { text: 'Not proven', appearance: 'moved' };

/** The day as the work item writes it, so the panel and the item never show two days for one check. */
export const dayOf = (time: number): string =>
  new Date(time).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) + ' UTC';

/** The three numbers in one line. Nothing when the check showed no number. */
export function numbersOf({ old, new: after, counted }: PanelResult['shown']): string | null {
  if (old === null && after === null && counted === null) return null;
  const shown = (n: number | null) => n?.toLocaleString('en-US') ?? 'missing';
  const parts = ['Before ' + shown(old), 'after ' + shown(after), counted === null ? 'not counted' : 'counted ' + shown(counted)];
  return parts.join(', ') + '.';
}

export function endsOf(ends: string | null): string {
  if (ends === null) return 'Jira has not given an end date for the old call yet.';
  const exact = /^\d{4}-\d\d-\d\d$/.test(ends) && !Number.isNaN(Date.parse(ends));
  return 'The old call ends on ' + (exact ? dayOf(Date.parse(ends)) : ends) + '.';
}

export const placeOf = (file: string, line: number | null): string => (line === null ? file : file + ':' + line);
