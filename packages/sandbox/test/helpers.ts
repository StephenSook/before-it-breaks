import { vi } from 'vitest';
import type { BoxRun, EntryPoint, Limits, SourceFile } from '@bib/contracts';
import { runInBox, type BoxInput, type Door, type DoorRequest } from '../src/index.ts';

// Every run has its own limits, so a test can't hang. On a busy computer a few long ones need more than the usual 5 s.
vi.setConfig({ testTimeout: 60_000 });

export const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

export const entry = (file = 'src/index.js', fn = 'run', exported = true): EntryPoint => ({ file, fn, exported, params: [] });

export const answer = (value: unknown, status = 200, headers: Record<string, string> = { 'content-type': 'application/json' }) => ({
  status,
  headers,
  body: typeof value === 'string' ? value : JSON.stringify(value),
});

/** A door that says yes to everything and remembers what it was asked. The box must never ask it for a change. */
export function openDoor(say: (request: DoorRequest) => unknown = () => ({ ok: 1 })): { door: Door; sent: DoorRequest[] } {
  const sent: DoorRequest[] = [];
  return {
    sent,
    door: async (request) => {
      sent.push(request);
      return answer(say(request));
    },
  };
}

export interface Tried {
  run: BoxRun;
  logs: string[];
  sent: DoorRequest[];
  /** The answer as a normal value. */
  value: unknown;
}

export type Options = Partial<Omit<BoxInput, 'limits'>> & { limits?: Partial<Limits>; say?: (request: DoorRequest) => unknown };

/** Runs one file, or a few, in the box. */
export async function box(code: string | Record<string, string>, { say, ...options }: Options = {}): Promise<Tried> {
  const { door, sent } = openDoor(say);
  const logs: string[] = [];
  const files: SourceFile[] = Object.entries(typeof code === 'string' ? { 'src/index.js': code } : code).map(([path, text]) => ({ path, text }));
  const run = await runInBox({ files, entry: entry(), args: [], now: NOW, seed: 1, door, log: (line) => logs.push(line), ...options });
  return { run, logs, sent, value: run.tagged === undefined ? undefined : plain(JSON.parse(run.tagged)) };
}

/** A tagged answer as a normal value. What can't be compared shows up by name. */
export function plain(tagged: unknown): unknown {
  const [kind, value] = tagged as [string, unknown];
  if (kind === 'a') return (value as unknown[]).map(plain);
  if (kind === 'o') return Object.fromEntries((value as [string, unknown][]).map(([name, inner]) => [name, plain(inner)]));
  if (kind === 'n') return Number(value);
  if (kind === 'd') return new Date(value as string);
  if (kind === 'x') return { cannotCompare: value };
  return kind === 'z' ? null : value;
}

/** One file with one function in it. */
export const fn = (body: string, before = ''): string =>
  `import api, { route, assumeTrustedRoute } from '@forge/api';\n${before}\nexport async function run(...args) {\n${body}\n}\n`;
