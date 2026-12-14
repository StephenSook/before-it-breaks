import { parentPort, workerData } from 'node:worker_threads';
import { openMachine, type AnswerMessage, type AskMessage, type Ending, type Job, type Machine, type Running } from './engine.ts';
import type { Refusal } from '@bib/contracts';

// The thread around one box. It gets no environment and no keys, and we can end it from outside at any moment.

export type FromWorker = { cpuMs: number; peakBytes: number } & (
  | { type: 'ready' }
  | { type: 'ask'; ask: AskMessage }
  | { type: 'refuse'; refusal: Refusal }
  | { type: 'line'; text: string }
  /** `lines` is how many the code printed, also the ones that were not sent. */
  | { type: 'end'; ending: Ending; lines: number }
  | { type: 'failed'; message: string }
);

const port = parentPort;
if (!port) throw new Error('This file runs in a thread of its own.');
const { machine, job } = workerData as { machine: Machine; job: Job };

let running: Running | undefined;
type Message = FromWorker extends infer M ? (M extends unknown ? Omit<M, 'cpuMs' | 'peakBytes'> : never) : never;
const send = (message: Message): void => port.postMessage({ ...message, ...(running?.used() ?? { cpuMs: 0, peakBytes: 0 }) });

openMachine(machine, job, {
  ask: (ask) => send({ type: 'ask', ask }),
  refuse: (refusal) => send({ type: 'refuse', refusal }),
  line: (text) => send({ type: 'line', text }),
  end: (ending, lines) => send({ type: 'end', ending, lines }),
}).then(
  (opened) => {
    running = opened;
    port.on('message', (message: AnswerMessage) => opened.answer(message));
    send({ type: 'ready' });
    opened.begin();
  },
  (error: unknown) => send({ type: 'failed', message: String(error).slice(0, 500) }),
);
