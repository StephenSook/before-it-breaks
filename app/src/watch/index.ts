import { notBuilt } from '../not-built.ts';

/** Once a day: read Atlassian's public notices. It has no signed-in person and never touches Jira. */
export function watch(): void {
  console.warn(notBuilt('The daily watch').say);
}
