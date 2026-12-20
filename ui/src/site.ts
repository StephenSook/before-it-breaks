// What a screen may use from the world around the page. The real one talks to Jira, the pretend one records.
import type { Flow, Site, State } from './flow.ts';

export interface PageSite extends Site {
  agent?: Promise<((prompt: string) => Promise<void>) | null>;
  now(): number;
  /** Opens a link the way Jira allows from inside its frame. */
  open(url: string): void;
  /** Hands a file to the browser. Must be called straight from a click. */
  download(name: string, text: string): void;
}

export interface StepProps {
  state: State;
  flow: Flow;
  site: PageSite;
}
