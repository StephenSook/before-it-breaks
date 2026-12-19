import type { Level, ScanSource, SourceFile, Which } from '@bib/contracts';
import { wantsAccess } from '../jira/ask.ts';
import { Plain } from '../plain.ts';
import { PLANTS, type PlantId } from '../proof/planted.ts';

// The edge between the page and us. What comes in is checked here, and what goes out is a plain sentence.

const WRONG = 'The page sent something that we do not understand. Reload the page and try again.';
const OURS = 'Something went wrong on our side. Nothing in Jira was changed. Try again.';

type Input = Record<string, unknown>;

const no = (): never => {
  throw new Plain(WRONG);
};
const text = (value: unknown, most: number): string => (typeof value === 'string' && value.length <= most && value.isWellFormed() ? value : no());
/** Ids are made by us. Anything else in them never reaches a storage key. */
const id = (value: unknown): string => (typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value) ? value : no());
const oneOf = <T extends string>(value: unknown, words: readonly T[]): T => (words.includes(value as T) ? (value as T) : no());

export const asInput = (value: unknown): Input => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Input) : no());

const LEVELS: readonly Level[] = ['cheap', 'fallback'];
const READS: readonly Which[] = ['old', 'swap', 'new', 'old2', 'old3', 'swap2', 'new2', 'control'];

export const scanIdIn = ({ scanId }: Input): string => id(scanId);
export const proofIdIn = ({ proofId }: Input): string => id(proofId);
export const batchIdIn = ({ batchId }: Input): string => id(batchId);
/** Jira's own number of a space. It goes into an address, so nothing but digits gets through. */
export const projectIdIn = ({ projectId }: Input): string => (typeof projectId === 'string' && /^\d{1,19}$/.test(projectId) ? projectId : no());
export const callIdIn = ({ callId }: Input): string => text(callId, 1_000);
export const levelIn = ({ level }: Input): Level => oneOf(level, LEVELS);
export const whichIn = ({ which }: Input): Which => oneOf(which, READS);
/** No list that a check can read is longer than this, so no place in one is higher. */
const MOST_PLACES = 10_000_000;
/**
 * The place of the item that a person picked for the test that is shown, counted from 1. Only that test takes one.
 * A page that names none gets the test as our backend picks it.
 */
export function positionIn({ position, which }: Input): number | undefined {
  if (position === undefined) return undefined;
  return which === 'control' && Number.isSafeInteger(position) && (position as number) >= 1 && (position as number) <= MOST_PLACES ? (position as number) : no();
}
export const appIn = ({ app = '' }: Input): string => text(app, 24);
/** A check is about the maker's code, unless the page asks for the calls alone. */
export const scopeIn = ({ scope = 'code' }: Input): 'code' | 'call' => oneOf(scope, ['code', 'call'] as const);
/** Only a clear yes plays the day when the old call is gone. A page that says nothing gets the real check. */
export const play410In = ({ play410 = false }: Input): boolean => (typeof play410 === 'boolean' ? play410 : no());
/** Which fault to put into our own sample. Nothing is the normal case. */
export const plantedIn = ({ planted }: Input): PlantId | undefined => (planted === undefined ? undefined : oneOf(planted, PLANTS));
export const mineOnlyIn = ({ mineOnly = false }: Input): boolean => (typeof mineOnly === 'boolean' ? mineOnly : no());
/** The name of one change that the daily read saw. We make these names ourselves, so nothing else gets through. */
export const changeIdIn = (input: Input): string => (Object.keys(input).join() === 'id' && typeof input.id === 'string' && /^[A-Za-z0-9_-]{43}$/.test(input.id) ? input.id : no());
/** The one field of a question that takes exactly one of these. */
export const onlyFieldIn = <T extends string>(input: Input, names: readonly T[]): T => (Object.keys(input).length === 1 ? oneOf(Object.keys(input)[0], names) : no());
/** Jira's own number of a board. It goes into an address, so nothing but digits gets through. */
export const boardIdIn = ({ boardId }: Input): string => (typeof boardId === 'string' && /^\d{1,19}$/.test(boardId) ? boardId : no());
/** Jira's own number of a saved filter, and nothing else in the question. It goes into an address, so only digits get through. */
export const filterIdIn = (input: Input): string => (Object.keys(input).join() === 'id' && typeof input.id === 'string' && /^\d{1,19}$/.test(input.id) ? input.id : no());
/** What a person typed to find a space, without the spaces around it. */
export const searchIn = ({ search }: Input): string => text(search, 200).trim();
/**
 * Where a work item may go: a search, or the board that was checked. With a board, `dated` says whether the item will
 * carry a due date. An older page sends no `dated`, which means yes.
 */
export function spaceAskIn(input: Input): { search: string } | { boardId: string; dated: boolean } {
  const keys = Object.keys(input).sort().join();
  if (keys === 'search') return { search: searchIn(input) };
  if (keys === 'boardId') return { boardId: boardIdIn(input), dated: true };
  if (keys === 'boardId,dated' && typeof input.dated === 'boolean') return { boardId: boardIdIn(input), dated: input.dated };
  return no();
}
/** A question that takes no input. Anything in it is a page we do not know. */
export const nothingIn = (input: Input): void => void (Object.keys(input).length === 0 || no());

/** Inputs for the maker's function. They come from a person, and only JSON can carry them into the box. */
export function argsIn({ args }: Input): unknown[] {
  if (!Array.isArray(args) || args.length > 20) return no();
  if (JSON.stringify(args).length > 10_000) throw new Plain('These inputs are too long.');
  return args as unknown[];
}

function fileIn(value: unknown): SourceFile {
  const { path, text: body } = asInput(value);
  const name = text(path, 300);
  if (typeof body !== 'string' || name === '' || /[\0\\]|^\/|(^|\/)\.\.(\/|$)/.test(name)) return no();
  return { path: name, text: body };
}

export function sourceIn({ source }: Input): ScanSource {
  const given = asInput(source);
  const kind = oneOf(given.kind, ['sample', 'repo', 'files', 'pull-request'] as const);
  if (kind === 'sample') return { kind };
  if (kind === 'pull-request') return { kind, url: text(given.url, 500) };
  if (kind === 'repo') return { kind, url: text(given.url, 500), ref: text(given.ref, 200) };
  if (!Array.isArray(given.files)) return no();
  const files = given.files.map(fileIn);
  if (new Set(files.map(({ path }) => path)).size !== files.length) throw new Plain('Two files have the same name. Pick the folder again.');
  return { kind, files };
}

/** An error for the page: its sentence and nothing about our code. */
function forPage(sentence: string): Error {
  const error = new Error(sentence);
  error.stack = sentence;
  return error;
}

/**
 * Runs one answer. The request for access goes to Jira's page exactly as Forge threw it, or the person never sees the
 * "Allow access" button. `report` gets the kind of an unknown error and where it came from, never its words. `ours` is
 * what the person reads then. A call that may have changed Jira says so there.
 */
export async function atTheEdge<T>(run: () => Promise<T>, report: (line: Record<string, string>) => void, ours = OURS): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (wantsAccess(error)) throw error;
    if (error instanceof Plain) throw forPage(error.message);
    const { name = 'unknown', stack = '' } = (error ?? {}) as Partial<Error>;
    const at = /([\w.-]+\.(?:m?js|ts):\d+:\d+)/.exec(stack.slice(stack.indexOf('\n    at ')))?.[1] ?? '';
    report({ step: 'failed', kind: String(name).replace(/[^\w ]/g, '').slice(0, 40), at });
    throw forPage(ours);
  }
}
