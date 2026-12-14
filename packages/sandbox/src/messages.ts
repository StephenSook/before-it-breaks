import { LIMITS, type Limits } from '@bib/contracts';
import type { Ending } from './engine.ts';
import { MAX_METHOD, MAX_PATH } from './sizes.ts';
import type { FromWorker } from './worker.ts';

// The thread runs a stranger's code, so its messages are data from outside. This checks the shape of each one. A message
// that is not as it should be gives `undefined`, and then the run ends.

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** What the box itself may refuse. Everything else is ours to say. */
const FROM_BOX: readonly unknown[] = ['other-site', 'bad-path', 'storage', 'missing-part'];

function readEnding(value: unknown): Ending | undefined {
  if (!isObject(value)) return undefined;
  const { state, tagged, errorName, errorMessage, stoppedBy } = value;
  if (state === 'ok' && isText(tagged)) return { state, tagged };
  if (state === 'threw' && isText(errorName) && isText(errorMessage)) return { state, errorName, errorMessage };
  if (state === 'stopped' && isText(stoppedBy) && Object.hasOwn(LIMITS, stoppedBy)) return { state, stoppedBy: stoppedBy as keyof Limits };
  return undefined;
}

export function readMessage(raw: unknown): FromWorker | undefined {
  if (!isObject(raw) || !isAmount(raw.cpuMs) || !isAmount(raw.peakBytes)) return undefined;
  const used = { cpuMs: raw.cpuMs, peakBytes: raw.peakBytes };
  switch (raw.type) {
    case 'ready':
      return { type: 'ready', ...used };
    case 'line':
      return isText(raw.text) ? { type: 'line', text: raw.text, ...used } : undefined;
    case 'failed':
      return isText(raw.message) ? { type: 'failed', message: raw.message, ...used } : undefined;
    case 'end': {
      const ending = readEnding(raw.ending);
      return ending && isAmount(raw.lines) ? { type: 'end', ending, lines: raw.lines, ...used } : undefined;
    }
    case 'refuse': {
      if (!isObject(raw.refusal)) return undefined;
      const { reason, detail, method, path } = raw.refusal;
      if (!FROM_BOX.includes(reason) || !isText(detail) || !isText(method) || !isText(path)) return undefined;
      return { type: 'refuse', refusal: { reason: reason as 'storage', detail, method, path }, ...used };
    }
    case 'ask': {
      if (!isObject(raw.ask)) return undefined;
      const { id, method, path, as, body } = raw.ask;
      if (!Number.isSafeInteger(id) || !isText(method) || !isText(path) || (as !== 'user' && as !== 'app') || (body !== null && !isText(body))) return undefined;
      // The thread cuts these before it sends them.
      if (method.length > MAX_METHOD + 1 || path.length > MAX_PATH + 1) return undefined;
      return { type: 'ask', ask: { id: id as number, method, path, as, body }, ...used };
    }
    default:
      return undefined;
  }
}
