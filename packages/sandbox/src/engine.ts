import { EvalFlags, JSException, JSValueHandle, QuickJS } from 'quickjs-wasi';
import { FACTORY_VERSION, type BoxRun, type EntryPoint, type Limits, type Refusal, type SourceFile } from '@bib/contracts';
import { makeResolver, tidyPath } from './files.ts';
import { makeStandIns } from './inside/forge.ts';
import { start, type Setup } from './inside/start.ts';
import { makeTagger } from './inside/tagger.ts';
import { addLanguages, addUrls } from './inside/web.ts';
import { makeLanguages } from './intl.ts';
import { ANSWER_HEADERS, MAX_LANGUAGE_TEXT, MAX_METHOD, MAX_PATH, MAX_REFUSALS, MAX_UNCAUGHT, questionBytes } from './sizes.ts';

// One QuickJS machine for one run. It knows nothing about Jira, Forge or who is signed in. Every function the box can
// call is in `hands` below. They take and give text and numbers, never an object of ours, and they never throw: the
// engine would copy the error's stack, with our folder names, into the box.

export interface Machine {
  engine: WebAssembly.Module;
  url: WebAssembly.Module;
  encoding: WebAssembly.Module;
  structuredClone: WebAssembly.Module;
}

export interface Job {
  files: SourceFile[];
  entry: EntryPoint;
  /** The arguments as JSON. */
  args: string;
  now: number;
  seed: number;
  limits: Limits;
}

export interface AskMessage {
  id: number;
  method: string;
  path: string;
  as: 'user' | 'app';
  body: string | null;
}

export interface AnswerMessage {
  id: number;
  kind: 'ok' | 'refused' | 'failed';
  status: number;
  /** As JSON. */
  headers: string;
  body: string;
}

export type Ending = Pick<BoxRun, 'state' | 'tagged' | 'errorName' | 'errorMessage' | 'stoppedBy'>;

export interface Outside {
  ask(message: AskMessage): void;
  refuse(refusal: Refusal): void;
  line(text: string): void;
  /** `lines` is how many the code printed. Only the first of them were given to `line`. */
  end(ending: Ending, lines: number): void;
}

export interface Running {
  /** Reads the maker's files and calls the function. */
  begin(): void;
  answer(message: AnswerMessage): void;
  /** Time spent inside the engine so far, and the memory it holds. */
  used(): { cpuMs: number; peakBytes: number };
}

const PRELUDE = `(hands, setup) => {
'use strict';
return (${start})(hands, JSON.parse(setup), { makeTagger: ${makeTagger}, makeStandIns: ${makeStandIns}, addUrls: ${addUrls}, addLanguages: ${addLanguages} });
}`;
const MAIN = 'sealed-box-main';
const STAND_INS = 'sealed-box-stand-ins';
const ENTRY = '__sealed_box_entry';
/** Enough for code that calls itself a few thousand times. More would overflow the thread's own stack first. */
const STACK_BYTES = 256 * 1024;

/** The memory of the engine. It gets a new buffer every time it grows. */
type Held = { readonly buffer: ArrayBuffer };

export async function openMachine(machine: Machine, job: Job, outside: Outside): Promise<Running> {
  const { limits, entry } = job;
  const files = new Map(job.files.map(({ path, text }) => [tidyPath(path), text]));
  const resolve = makeResolver(job.files);
  const languages = makeLanguages();
  const standIns = new Map<string, string>();

  let memory: Held | undefined;
  let stoppedBy: keyof Limits | undefined;
  let broken = false;
  let ended = false;
  let result: Ending | undefined;
  let waiting = 0;
  let cpu = 0;
  let enteredAt: number | undefined;

  const spent = () => cpu + (enteredAt === undefined ? 0 : performance.now() - enteredAt);
  const bytes = () => memory?.buffer.byteLength ?? 0;
  const stop = (limit: keyof Limits): void => {
    stoppedBy ??= limit;
  };
  let lines = 0;
  const told = new Set<string>();
  /** The same refusal again is not sent again. When the record is full the run ends, and nothing more is sent. */
  const refuse = (reason: Refusal['reason'], detail: string, method = '', path = ''): void => {
    const key = JSON.stringify([reason, detail, method, path]);
    if (told.has(key) || told.size >= MAX_REFUSALS) return;
    told.add(key);
    outside.refuse({ method, path, reason, detail });
    if (told.size >= MAX_REFUSALS) stop('maxCalls');
  };

  /** Promises that failed with nobody to catch them. Node ends the program then, so it can't count as an answer. */
  const uncaught = new Map<number, { promise: JSValueHandle; error: JSValueHandle }>();

  const vm = await QuickJS.create({
    wasm: machine.engine,
    extensions: [
      { name: 'url', wasm: machine.url },
      { name: 'encoding', wasm: machine.encoding },
      { name: 'structured_clone', wasm: machine.structuredClone },
    ],
    memoryLimit: limits.memBytes,
    maxStackSize: STACK_BYTES,
    timezoneOffset: 0,
    interruptHandler: () => {
      if (spent() > limits.cpuMs) stop('cpuMs');
      // The engine counts what is in use. What it has thrown away but not given back is counted here.
      if (bytes() > limits.memBytes * 2) stop('memBytes');
      return stoppedBy !== undefined;
    },
    wasi: (held: Held) => {
      memory = held;
      let state = job.seed >>> 0;
      return {
        clock_time_get: (_clock: number, _precision: bigint, at: number) => {
          new DataView(held.buffer).setBigUint64(at, BigInt(Math.trunc(job.now)) * 1_000_000n, true);
          return 0;
        },
        random_get: (at: number, length: number) => {
          const out = new Uint8Array(held.buffer, at, length);
          for (let i = 0; i < length; i++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            out[i] = state >>> 24;
          }
          return 0;
        },
        // The engine's own notes would go to our screen.
        fd_write: (_fd: number, pieces: number, count: number, written: number) => {
          const view = new DataView(held.buffer);
          let total = 0;
          for (let i = 0; i < count; i++) total += view.getUint32(pieces + i * 8 + 4, true);
          view.setUint32(written, total, true);
          return 0;
        },
      };
    },
    onUnhandledRejection: (promise: JSValueHandle, error: JSValueHandle, handled: boolean) => {
      try {
        const id = promise.identity;
        if (!handled) {
          if (uncaught.size >= MAX_UNCAUGHT) stop('memBytes');
          else uncaught.set(id, { promise: promise.dup(), error: error.dup() });
          return;
        }
        const known = uncaught.get(id);
        uncaught.delete(id);
        known?.promise.dispose();
        known?.error.dispose();
      } catch {
        broken = true;
      }
    },
    moduleLoader: {
      // Errors are thrown as text here. The engine copies the stack of a real Error into the box.
      normalize: (from: string, wanted: string) => {
        if (standIns.has(wanted)) return wanted;
        if (from === MAIN) return wanted;
        if (!wanted.startsWith('.')) {
          refuse('missing-part', `the package ${wanted.slice(0, 200)}`);
          throw `The package ${wanted} is not in the sealed box`;
        }
        const found = resolve(from, wanted);
        if ('path' in found) return found.path;
        refuse('missing-part', `the file ${found.problem.slice(0, 300)}`);
        throw `The file ${found.problem}`;
      },
      load: (name: string) => {
        const own = standIns.get(name);
        if (own !== undefined) return own;
        const text = files.get(name);
        if (text === undefined) throw `The file ${name} is not in the files we were given`;
        if (name.endsWith('.json')) return `export default JSON.parse(${JSON.stringify(text)});`;
        // A function that the file keeps to itself gets a way out under a name of our own.
        return name === tidyPath(entry.file) && !entry.exported ? `${text}\n;export { ${entry.fn} as ${ENTRY} };` : text;
      },
    },
  });
  const inner = vm._getExports();

  /** Every step into the engine goes through here, so its time is counted. */
  const enter = <T>(fn: () => T): T => {
    if (enteredAt !== undefined) return fn();
    enteredAt = performance.now();
    try {
      return fn();
    } finally {
      cpu += performance.now() - enteredAt;
      enteredAt = undefined;
    }
  };

  const hands = vm.newObject();
  const hand = (name: string, fn: (...args: JSValueHandle[]) => JSValueHandle | void): void => {
    const handle = vm.newFunction(`sealed-box-${name}`, (...args) => {
      try {
        return fn(...args) ?? vm.undefined;
      } catch {
        // Only a broken engine gets here. The run ends and its answer is thrown away.
        broken = true;
        stop('cpuMs');
        return vm.undefined;
      }
    });
    vm.setProp(hands, name, handle);
    handle.dispose();
  };
  /**
   * Text from the box. Its length is read before it is copied. Our own code in the box has cut it already, so a longer one
   * means that the box is no longer ours, and then the run is worth nothing.
   */
  const text = (handle: JSValueHandle | undefined, most: number): string => {
    if (handle === undefined || !handle.isString) return '';
    if (handle.getProp('length').consume((length) => length.toNumber()) > most) throw new Error('longer than the box ever sends');
    return handle.toString();
  };
  hand('line', (line) => {
    if (lines++ < limits.maxLog) outside.line(text(line, 1_010));
  });
  hand('refuse', (reason, detail, method, path) => refuse(text(reason, 20) as Refusal['reason'], text(detail, 310), text(method, 30), text(path, 310)));
  hand('stop', (limit) => stop(text(limit, 20) as keyof Limits));
  hand('ask', (id, method, path, as, body) => {
    // The box has cut and counted these already. `text` checks each length again before it copies anything.
    const ask: AskMessage = {
      id: id?.toNumber() ?? 0,
      method: text(method, MAX_METHOD + 1),
      path: text(path, MAX_PATH + 1),
      as: text(as, 4) === 'user' ? 'user' : 'app',
      body: body?.isString ? text(body, limits.maxRequestBytes) : null,
    };
    if (questionBytes(ask) > limits.maxRequestBytes) return stop('maxRequestBytes');
    waiting++;
    outside.ask(ask);
  });
  hand('done', (state, first, message) => {
    result ??= text(state, 5) === 'ok' ? { state: 'ok', tagged: text(first, limits.maxResultBytes) } : { state: 'threw', errorName: text(first, 110), errorMessage: text(message, 610) };
  });
  hand('kind', (value) => vm.newString(value === undefined ? '' : value.isProxy ? 'Proxy' : (value.className ?? 'thing with no name')));
  // As JSON one character can take six.
  hand('intl', (question) => vm.newString(languages.ask(text(question, MAX_LANGUAGE_TEXT * 6 + 100_000))));
  hand('compare', (collator, a, b) => vm.newNumber(languages.compare(text(collator, 100_000), text(a, MAX_LANGUAGE_TEXT), text(b, MAX_LANGUAGE_TEXT))));

  const failed = (errorName: string, errorMessage: string): Ending => ({ state: 'threw', errorName, errorMessage });
  const brokeDown = (): Ending => failed('BoxBroke', 'The sealed box broke while this code ran.');

  /** What an error from the engine means for the run. */
  const read = (error: JSValueHandle): Ending => {
    if (stoppedBy) return { state: 'stopped', stoppedBy };
    if (inner.qjs_is_uncatchable_error(error.ptr) !== 0) {
      // Out of memory is the only thing the engine stops on its own. Code can't throw an error of this kind.
      stop('memBytes');
      return { state: 'stopped', stoppedBy: 'memBytes' };
    }
    const told = vm.callFunction(controls.getProp('describe'), vm.undefined, error).consume((handle) => handle.toString());
    const [errorName, errorMessage] = JSON.parse(told) as [string, string];
    const lost = /^Could not find export '(.+)' in module '(.+)'/.exec(errorMessage);
    if (lost && standIns.has(lost[2] ?? '')) refuse('missing-part', `${lost[1]} from ${lost[2]}`);
    return failed(errorName, errorMessage);
  };
  const explain = (error: unknown): Ending => {
    if (stoppedBy && !broken) return { state: 'stopped', stoppedBy };
    if (!(error instanceof JSException) || broken) return brokeDown();
    try {
      return enter(() => read(error.handle));
    } catch {
      return stoppedBy && !broken ? { state: 'stopped', stoppedBy } : brokeDown();
    }
  };

  const end = (ending: Ending): void => {
    if (ended) return;
    ended = true;
    if (!stoppedBy && !broken) {
      // Also when an error ends the run: what the box still has to write down comes before its answer.
      try {
        enter(() => vm.callFunction(controls.getProp('settle'), vm.undefined).dispose());
      } catch {
        broken = true;
      }
    }
    outside.end(broken ? brokeDown() : stoppedBy ? { state: 'stopped', stoppedBy } : ending, lines);
  };

  /** Runs everything that is ready. The library's own loop would never end when a promise keeps starting another. */
  const pump = (): void => {
    for (let n = 1; inner.qjs_is_job_pending() !== 0; n++) {
      if (n % 64 === 0 && spent() > limits.cpuMs) stop('cpuMs');
      if (stoppedBy) throw new Error('stopped');
      if (inner.qjs_execute_pending_job() < 0) throw new JSException(vm.getException());
    }
    if (stoppedBy) throw new Error('stopped');
    for (const { error } of uncaught.values()) {
      const ending = read(error);
      end(ending.state === 'threw' ? { ...ending, errorMessage: `Nothing in the code caught this error. ${ending.errorMessage}` } : ending);
      return;
    }
  };
  const stateOf = (promise: JSValueHandle): 'waiting' | 'done' | 'failed' => (['waiting', 'done', 'failed'] as const)[promise.promiseState] ?? 'failed';
  const valueOf = (promise: JSValueHandle): JSValueHandle => new JSValueHandle(vm, inner.qjs_promise_result(promise.ptr));

  let controls = vm.undefined;
  let code: JSValueHandle | undefined;
  let started = false;

  /** Goes on until the code waits for Jira or has nothing left to do. */
  const goOn = (): void => {
    if (ended) return;
    try {
      enter(() => {
        for (;;) {
          pump();
          if (ended) return;
          if (!started && code) {
            const state = stateOf(code);
            if (state === 'failed') return end(read(valueOf(code)));
            if (state === 'done') {
              started = true;
              const namespace = valueOf(code).getProp('app');
              const name = vm.newString(entry.exported ? entry.fn : ENTRY);
              vm.callFunction(controls.getProp('run'), vm.undefined, namespace, name, vm.newString(job.args)).dispose();
              continue;
            }
          }
          // Timers wait for Jira, so a time limit that the code puts on a call never wins from the call.
          if (waiting > 0) return;
          if (vm.callFunction(controls.getProp('tick'), vm.undefined).consume((more) => more.toBoolean())) continue;
          return end(result ?? failed('NeverFinished', 'The code waits for something that never comes.'));
        }
      });
    } catch (error) {
      end(explain(error));
    }
  };

  // Our own parts first. The maker's code has not been read yet, so nothing here can be changed by it.
  enter(() => {
    const open = vm.evalCode(PRELUDE, 'sealed-box');
    const setup = vm.newString(JSON.stringify({ seed: job.seed, limits, factory: entry.factory !== undefined, maxPath: MAX_PATH, maxMethod: MAX_METHOD, answerHeaders: ANSWER_HEADERS, maxText: MAX_LANGUAGE_TEXT } satisfies Setup));
    controls = vm.callFunction(open, vm.undefined, hands, setup);
    hands.dispose();
    const names = JSON.parse(vm.callFunction(controls.getProp('names'), vm.undefined).toString()) as [string, string[]][];
    for (const [name, all] of names) {
      const part = `globalThis.__standIns[${JSON.stringify(name)}]`;
      const lines = all.map((key) => (key === 'default' ? `export default ${part}.default;` : `export const ${key} = ${part}.${key};`));
      standIns.set(name, lines.join('\n'));
    }
    vm.setProp(vm.global, '__standIns', controls.getProp('standIns'));
    const loaded = vm.evalCode(`${names.map(([name]) => `import ${JSON.stringify(name)};`).join('\n')}\ndelete globalThis.__standIns;`, STAND_INS, EvalFlags.TYPE_MODULE);
    pump();
    if (stateOf(loaded) !== 'done') throw new Error('The sealed box could not load its own parts.');
  });

  return {
    begin() {
      // The time limit starts here. What came before is our own code.
      cpu = 0;
      if (entry.factory && entry.factoryVersion !== FACTORY_VERSION) return end(failed('NotInTheBox', 'Scan this factory again before running it.'));
      if (entry.nonModule) return end(failed('NotInTheBox', 'The function is not available at the top level of this file.'));
      if (!files.has(tidyPath(entry.file))) return end(failed('NotInTheBox', `The file ${entry.file} is not in the files we were given.`));
      if (!/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(entry.fn)) return end(failed('NotInTheBox', 'The function has no name that we can call.'));
      try {
        enter(() => {
          code = vm.evalCode(`import * as app from ${JSON.stringify(tidyPath(entry.file))}; export { app };`, MAIN, EvalFlags.TYPE_MODULE);
          vm.markPromiseHandled(code);
        });
      } catch (error) {
        return end(explain(error));
      }
      goOn();
    },
    answer({ id, kind, status, headers, body }) {
      if (ended) return;
      waiting--;
      try {
        enter(() => {
          const args = [vm.newNumber(id), vm.newString(kind), vm.newNumber(status), vm.newString(headers), vm.newString(body)];
          vm.callFunction(controls.getProp('answer'), vm.undefined, ...args).dispose();
          for (const arg of args) arg.dispose();
        });
      } catch (error) {
        return end(explain(error));
      }
      goOn();
    },
    used: () => ({ cpuMs: Math.round(spent()), peakBytes: bytes() }),
  };
}
