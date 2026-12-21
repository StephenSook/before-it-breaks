import { REPOSITORY_PAGES, type PageCalls, type RepositoryResult, type ScanReport } from '@bib/contracts';
import { catalogue } from '../../../packages/catalogue/src/index.ts';
import { atReplacement } from '../../../packages/catalogue/src/replacement.ts';
import { unread } from '../../../ui/src/sendable.ts';
import { InputError } from '../input/errors.ts';
import { githubProject, publicRepositories, type loadRepo } from '../input/github.ts';
import { GitHubBusy } from '../input/http.ts';
import { wantsAccess } from '../jira/ask.ts';
import { HourFull } from '../store/hour.ts';
import { Plain } from '../plain.ts';
import { ownerOf, type Person, type Tools } from '../proof/check.ts';

function limit(error: GitHubBusy) {
  const retryAt = error.retry.retryAt?.toISOString();
  return { error: 'limited' as const, ...(retryAt && { retryAt }) };
}

export async function listRepositories(tools: Tools, person: Person, input: Record<string, unknown>): ReturnType<PageCalls['listRepositories']> {
  const { owner, page } = input;
  if (Object.keys(input).length !== 2 || typeof owner !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,38}$/i.test(owner) ||
      typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > REPOSITORY_PAGES) {
    throw new Plain('Type a GitHub user or organization name.');
  }
  // Each page costs one read, even if GitHub cannot return a list.
  const place = await tools.store.start(ownerOf(await tools.store.salt(), person), 'repositories');
  await place.keep();
  try {
    return await publicRepositories(owner, page);
  } catch (error) {
    if (wantsAccess(error)) throw error;
    if (error instanceof GitHubBusy && error.retry.limited) return limit(error);
    if (error instanceof InputError && error.code === 'not-found') return { error: 'missing' };
    return { error: 'network' };
  }
}

// The finder also recognizes Bitbucket and Confluence. Neither is a Jira retirement.
const jira = new Map(catalogue.entries
  .filter(entry => /^(jira|jsm)(-|$)/.test(entry.product) && entry.status !== 'withdrawn')
  .map(entry => [entry.id, entry]));

function summary(report: ScanReport) {
  const old = report.calls.filter(call => !call.alreadyMoved && !atReplacement(call, jira.get(call.call.entryId)));
  const moved = report.calls.length - old.length;
  const calls = [...old.map(call => call.call), ...report.reportOnly];
  const retiring = calls.filter(call => jira.has(call.entryId));
  const days = retiring.flatMap(call => {
    const day = jira.get(call.entryId)?.planFor ?? ('reason' in call && call.reason?.planFor);
    return day ? [day] : [];
  });
  const untraced = report.untraced?.some(row => jira.has(row.entryId)) ||
    Object.keys(report.untracedMore ?? {}).some(id => jira.has(id));
  return { count: retiring.length, ...(moved && { moved }), ...(untraced && { untraced }), earliest: days.sort()[0] ?? null };
}

/** Count repository reads separately from scans. Keep no code or results and leave the last scan alone. */
export async function scanRepository(tools: Tools, person: Person, input: Record<string, unknown>, load: typeof loadRepo): Promise<RepositoryResult> {
  const { project } = input;
  if (Object.keys(input).length !== 1 || !githubProject(project)) throw new Plain('Choose one public GitHub repository.');
  let place;
  try {
    place = await tools.store.start(ownerOf(await tools.store.salt(), person), 'repositories');
    const { files, commit, skipped } = await load('https://github.com/' + project);
    const report = tools.engine.scan(files);
    const partial = !report.filesRead || report.unreadable.length > 0 || unread(skipped) + unread(report.skipped) > 0;
    const result = { commit, ...summary(report), partial };
    await place.keep();
    return result;
  } catch (error) {
    // A failed cleanup must not hide a rate limit or the request for access.
    await place?.release().catch(() => tools.log({ step: 'repository-release-failed' }));
    if (error instanceof HourFull || wantsAccess(error)) throw error;
    if (error instanceof GitHubBusy && error.retry.limited) return limit(error);
    if (!(error instanceof InputError)) {
      tools.log({ step: 'repository-failed', kind: error instanceof Error ? error.name : typeof error });
      return { error: 'network' };
    }
    const { code } = error;
    return { error: code === 'empty-repo' || code === 'too-big' || code === 'no-code' || code === 'not-found' || code === 'timeout' ? code : 'network' };
  }
}
