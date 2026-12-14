import { notBuilt } from '../not-built.ts';

/** Jobs that take longer than a page can wait. No signed-in person is here, so nothing in it may read Jira for a verdict. */
export function work(): void {
  console.warn(notBuilt('The background queue').say);
}
