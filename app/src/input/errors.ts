import type { ScanReport } from '@bib/contracts';
import { Plain } from '../plain.ts';

const messages = {
  'not-found': 'We could not find that repository or version, or it is private.',
  'too-big': 'There is too much code or data to read, so please pick a smaller folder.',
  'no-code': 'We found no JavaScript or TypeScript we could read.',
  'no-jira': 'We found no Jira calls in the code we read.',
  'github-busy': 'GitHub is busy, so try again later or upload the folder.',
  'bitbucket-busy': 'Bitbucket is busy, so try again later or upload the folder.',
  'blocked': 'Our app does not have permission to read that host.',
  'bad-address': 'Enter a public GitHub or Bitbucket repository address and a valid version.',
  'ambiguous': 'A branch and tag share this name, so specify refs/heads/ or refs/tags/ before it.',
  'bad-folder': 'Pick a folder with valid, distinct file paths.',
  'broken': 'We could not read the download, so please upload the folder.',
  'timeout': 'The download took too long, so try again or upload the folder.',
};

/** Each of these sentences may go to the page as it is. */
export class InputError extends Plain {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}

/** Call after the engine has checked the files. An unread call must stay visible. */
export function requireJiraCalls(report: Pick<ScanReport, 'calls' | 'reportOnly' | 'unreadable' | 'otherAtlassianCalls'>): void {
  if (!report.calls.length && !report.reportOnly.length && !report.unreadable.length && !report.otherAtlassianCalls) throw new InputError('no-jira');
}
