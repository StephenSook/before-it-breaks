import api, { assumeTrustedRoute } from '@forge/api';
import type { DoorAnswer } from '@bib/sandbox';

/** One read of Jira, as the signed-in person. */
export type AskJira = (request: { method: string; path: string; body?: string }) => Promise<DoorAnswer>;

/**
 * Always the signed-in person, also when the maker's code asks as the app. The address has been through `checkRequest`
 * or was written by us, so it is a plain path of this site.
 */
export const askAsUser: AskJira = async ({ method, path, body }) => {
  const answer = await api.asUser().requestJira(assumeTrustedRoute(path), {
    method,
    // A redirect could lead away from the path that was checked. Nobody behind this door could see that.
    redirect: 'manual',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body }),
  });
  // The types of the browser leave out that headers are a list. On live Jira they are.
  const headers = Object.fromEntries((answer.headers as unknown as Map<string, string>).entries());
  return { status: answer.status, headers, body: await answer.text() };
};

/** Who is signed in. It is also the cheapest way to see whether this person has allowed the app. */
export const WHO_AM_I = '/rest/api/3/myself';

/**
 * Forge throws this when the person has not allowed the app yet. It must reach the page as it is, or Jira never shows
 * its "Allow access" button. We know it by its name, because it can come from another copy of the package.
 */
export const wantsAccess = (error: unknown): boolean => (error as Error | undefined)?.name === 'NEEDS_AUTHENTICATION_ERR';
