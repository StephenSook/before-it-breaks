import { Worker } from 'node:worker_threads';
import type { BoxRun, EntryPoint, Limits, Refusal, SourceFile, TapeEntry } from '@bib/contracts';
import { checkRequest, plainText, Refused, sha256, StopRun, type Door, type DoorAnswer, type DoorRequest } from './door.ts';
import type { AnswerMessage, AskMessage, Ending, Job } from './engine.ts';
import { readMessage } from './messages.ts';
import { tighten } from './limits.ts';
import { loadParts } from './parts.ts';
import { MAX_ANSWER_BYTES, MAX_ANSWERS_BYTES, MAX_CALLS_AT_ONCE, questionBytes } from './sizes.ts';

// Our side of the box. It starts the thread, decides what may go out, keeps the tape and ends the run.

/** What the caller knows about one call and the box does not. */
export type CallNotes = Pick<
  TapeEntry,
  'role' | 'targetSha256' | 'total' | 'pageSize' | 'items' | 'newItems' | 'scopesSeen' | 'fieldsSeen' | 'idsSha256' | 'ended'
>;

/**
 * Fills the parts of the tape that need to know which call is which. It is called once for each call that went through
 * the door, in the order of the questions, also when Jira did not answer (then the status is 0).
 */
export type Describe = (request: DoorRequest, answer: DoorAnswer) => CallNotes;

/** Knows nothing, so it says nothing: every call is `other`. */
export const describeNothing: Describe = () => ({ role: 'other', targetSha256: '', items: 0, newItems: 0, fieldsSeen: [], idsSha256: '', ended: false });

export interface BoxInput {
  /** Plain JavaScript. Our engine has taken the types out. */
  files: SourceFile[];
  entry: EntryPoint;
  args: unknown[];
  /** The clock of the box, in milliseconds. It stands still. */
  now: number;
  /** The same seed gives the same random numbers. */
  seed: number;
  door: Door;
  describe?: Describe;
  limits?: Partial<Limits>;
  /** One line for each thing the box refused or ended, and the first lines the code printed. They can hold text from Jira. */
  log?: (line: string) => void;
}

/** What we show the maker's code after it asked for a change. Nothing was sent. The run can never be called the same. */
const STAND_IN_FOR_WRITES: DoorAnswer = { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' };
/** The engine stops itself at `cpuMs`. Inside one of its own long loops it can't, so we end the thread a little later. */
const GRACE_MS = 1_000;
/** Room for a write in every call, and as much again for everything else. */
const MAX_REFUSALS = 500;

const REASONS: readonly Refusal['reason'][] = ['write', 'other-site', 'bad-path', 'limit', 'storage', 'missing-part'];

const isText = (value: unknown): value is string => typeof value === 'string';

/** Only plain headers with plain values, and nothing that signs somebody in. */
function cleanHeaders(headers: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof headers !== 'object' || headers === null) return out;
  for (const [name, value] of Object.entries(headers)) {
    if (isText(value) && !/cookie|authorization|token|secret/i.test(name)) out[name.toLowerCase()] = value.slice(0, 4_000);
  }
  return out;
}

function canRead(body: string): boolean {
  if (body === '') return true;
  try {
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

export async function runInBox(input: BoxInput): Promise<BoxRun> {
  const limits = tighten(input.limits);
  const { door, entry, now, seed } = input;
  const describe = input.describe ?? describeNothing;
  const log = input.log ?? (() => {});
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(seed)) throw new TypeError('The clock and the seed must be whole numbers.');
  const args = JSON.stringify(input.args);
  if (!Array.isArray(input.args) || !isText(args)) throw new TypeError('The arguments must be a list that JSON can hold.');
  const job: Job = { files: input.files.map(({ path, text }) => ({ path, text })), entry: { ...entry }, args, now, seed, limits };
  const { worker: file, machine } = await loadParts();

  const tape: TapeEntry[] = [];
  const refusals: Refusal[] = [];
  let used = { cpuMs: 0, peakBytes: 0 };
  let ready = false;
  let lines = 0;
  let received = 0;
  let asked = 0;

  const worker = new Worker(file, {
    workerData: { machine, job },
    // Nothing of ours goes along: no environment, no arguments, no loader flags, no screen.
    env: {},
    argv: [],
    execArgv: [],
    stdin: false,
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, codeRangeSizeMb: 16, stackSizeMb: 8 },
  });

  const ending = await new Promise<Ending>((resolve, reject) => {
    let over = false;
    let lastSign = performance.now();
    const finish = (end: Ending): void => {
      if (over) return;
      over = true;
      clearInterval(watch);
      clearTimeout(wall);
      resolve(end);
    };
    const fail = (error: Error): void => {
      if (over) return;
      over = true;
      clearInterval(watch);
      clearTimeout(wall);
      reject(error);
    };
    const stop = (stoppedBy: keyof Limits): void => finish({ state: 'stopped', stoppedBy });
    /** Every refusal comes through here, from the box, from our own check and from the door, and is cleaned here. */
    const refuse = (given: Refusal): void => {
      if (!REASONS.includes(given.reason)) return stopStrange();
      const refusal: Refusal = {
        method: plainText(given.method, 16),
        path: plainText(given.path, 300),
        reason: given.reason,
        detail: plainText(given.detail, 300),
        ...(/^[0-9a-f]{64}$/.test(given.bodySha256 ?? '') ? { bodySha256: given.bodySha256 as string } : {}),
      };
      const { method, path, reason, detail } = refusal;
      // Reading the same missing thing in a loop is one line. Every write counts.
      if (reason !== 'write' && refusals.some((r) => r.reason === reason && r.detail === detail && r.method === method && r.path === path)) return;
      refusals.push(refusal);
      log(`REFUSED ${reason}: ${[method, path, detail].filter((part) => part !== '').join(' ')}`);
      // A full list ends the run. To go on and drop the rest would let noise hide a write.
      if (refusals.length >= MAX_REFUSALS) stop('maxCalls');
    };
    /** The thread said something it never says. Whatever the reason, its answer is worth nothing. */
    const stopStrange = (): void => {
      refuse({ method: '', path: '', reason: 'limit', detail: 'The box said something that we do not know.' });
      stop('maxCalls');
    };

    const wall = setTimeout(() => stop('wallMs'), limits.wallMs);
    const watch = setInterval(() => {
      // With every question answered, the box can only be busy with itself.
      const quiet = performance.now() - lastSign;
      if (!ready || queue.length > 0 || quiet < limits.cpuMs + GRACE_MS) return;
      used = { ...used, cpuMs: Math.round(used.cpuMs + quiet) };
      stop('cpuMs');
    }, 250);

    // Answers go back in the order of the questions, whichever comes first. So the code runs the same way every time.
    type Slot = { send?: () => void };
    const queue: Slot[] = [];
    const flush = (): void => {
      while (!over && queue[0]?.send) queue.shift()?.send?.();
    };
    // At most a few calls at once, in the order of the questions.
    let atOnce = 0;
    const line: (() => void)[] = [];
    const turn = (): Promise<void> => {
      if (atOnce++ < MAX_CALLS_AT_ONCE) return Promise.resolve();
      return new Promise((go) => line.push(go));
    };
    const done = (): void => {
      atOnce--;
      line.shift()?.();
    };
    const reply = (id: number, kind: AnswerMessage['kind'], answer: DoorAnswer): void => {
      lastSign = performance.now();
      worker.postMessage({ id, kind, status: answer.status, headers: JSON.stringify(answer.headers), body: answer.body } satisfies AnswerMessage);
    };

    const ask = async (message: AskMessage): Promise<void> => {
      const { id, method, path, as, body } = message;
      // The box counts these too. This is the second lock on the same door.
      if (++asked > limits.maxCalls) return stop('maxCalls');
      if (questionBytes(message) > limits.maxRequestBytes) return stop('maxRequestBytes');
      const slot: Slot = {};
      queue.push(slot);
      const hold = (send: () => void): void => {
        slot.send = send;
        flush();
      };
      const deny = (refusal: Refusal): void => {
        refuse(refusal);
        hold(() =>
          refusal.reason === 'write'
            ? reply(id, 'ok', STAND_IN_FOR_WRITES)
            : reply(id, 'refused', { status: 0, headers: {}, body: `${refusal.method} ${refusal.path}: ${refusal.detail} This` }),
        );
      };

      const checked = checkRequest({ method, path, as, ...(body === null ? {} : { body }) });
      if (!checked.ok) return deny(checked.refusal);
      const { request } = checked;
      await turn();
      if (over) return;
      const started = performance.now();
      let answer: DoorAnswer = { status: 0, headers: {}, body: '' };
      let came = false;
      try {
        const given = await door({ ...request });
        if (Number.isInteger(given?.status) && isText(given.body)) {
          answer = { status: given.status, headers: cleanHeaders(given.headers), body: given.body };
          came = true;
        }
      } catch (error) {
        if (error instanceof Refused) return deny(error.refusal);
        if (error instanceof StopRun) return stop(error.limit);
        // Forge shows its "Allow access" button only when this error reaches it, so it leaves here as it came.
        if ((error as Error | undefined)?.name === 'NEEDS_AUTHENTICATION_ERR') return fail(error as Error);
        log(`FAILED ${request.method} ${plainText(request.path, 300)}`);
      } finally {
        done();
      }
      if (over) return;
      const ms = Math.round(performance.now() - started);
      const bytes = Buffer.byteLength(answer.body);
      const hash = sha256(answer.body);
      const write = (bodyValid: boolean): void => {
        tape.push({
          n: tape.length + 1,
          method: request.method as 'GET' | 'POST',
          path: request.path,
          ...describe(request, answer),
          asked: 'user',
          codeAskedAs: request.as,
          status: answer.status,
          bodyValid,
          bytes,
          sha256: hash,
          ms,
        });
        log(`SENT ${request.method} ${plainText(request.path, 300)} ${answer.status}`);
      };

      // Counted the moment it comes, also when it still has to wait for its turn.
      received += bytes;
      if (bytes > MAX_ANSWER_BYTES || received > MAX_ANSWERS_BYTES) {
        answer = { ...answer, body: '' };
        write(false);
        refuse({ method: request.method, path: request.path, reason: 'limit', detail: `An answer of ${bytes} bytes is too large, or all answers together are.` });
        return stop('memBytes');
      }

      hold(() => {
        try {
          write(came && canRead(answer.body));
        } catch (error) {
          return fail(new Error(`describe() failed: ${String(error)}`));
        }
        // The code learns that the call failed, not why. The reason could hold something of ours.
        reply(id, came ? 'ok' : 'failed', came ? answer : { status: 0, headers: {}, body: 'The call to Jira failed.' });
      });
    };

    worker.on('message', (raw: unknown) => {
      if (over) return;
      const message = readMessage(raw);
      if (!message || (message.type === 'ask' && message.ask.id !== asked + 1)) return stopStrange();
      lastSign = performance.now();
      used = { cpuMs: Math.max(used.cpuMs, message.cpuMs), peakBytes: Math.max(used.peakBytes, message.peakBytes) };
      switch (message.type) {
        case 'ready':
          ready = true;
          break;
        case 'ask':
          ask(message.ask).catch((error: unknown) => fail(new Error(`The door broke: ${String(error)}`)));
          break;
        case 'refuse':
          refuse(message.refusal);
          break;
        case 'line':
          if (++lines <= limits.maxLog) log(`PRINTED ${plainText(message.text, 1_000)}`);
          break;
        case 'end':
          if (message.ending.tagged !== undefined && Buffer.byteLength(message.ending.tagged) > limits.maxResultBytes) stop('maxResultBytes');
          else finish(message.ending);
          break;
        case 'failed':
          fail(new Error(`The sealed box could not start. ${message.message}`));
      }
    });
    worker.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') stop('memBytes');
      else if (ready) finish({ state: 'threw', errorName: 'BoxBroke', errorMessage: 'The sealed box broke while this code ran.' });
      else fail(new Error(`The sealed box could not start. ${error.message}`));
    });
    worker.on('exit', () => fail(new Error('The sealed box ended without an answer.')));
  }).finally(() => worker.terminate());

  if (lines > limits.maxLog) log(`PRINTED ${lines - limits.maxLog} more lines that we did not keep`);
  if (ending.state === 'stopped') log(`STOPPED by ${ending.stoppedBy}`);
  if (ending.state === 'threw') {
    ending.errorName = plainText(ending.errorName, 100);
    ending.errorMessage = plainText(ending.errorMessage, 700);
    log(`THREW ${ending.errorName}: ${ending.errorMessage}`);
  }
  return { ...ending, tape: [...tape], refusals: [...refusals], ...used };
}
