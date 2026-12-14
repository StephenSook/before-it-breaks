// Run by twin.test.ts in a plain Node process of its own, in UTC as on Forge. It runs each snippet and gives its answer
// as tagged text, made by the same tagger that the box uses.
import { types } from 'node:util';
import { makeTagger } from '../src/inside/tagger.ts';

const kind = (value: object): string =>
  types.isProxy(value) ? 'Proxy' : Array.isArray(value) ? 'Array' : types.isDate(value) ? 'Date' : Object.prototype.toString.call(value).slice(8, -1);
const tag = makeTagger(kind, 1e7, () => {
  throw new Error('too big');
});
const AsyncFunction = (async () => {}).constructor as new (code: string) => () => Promise<unknown>;

let input = '';
for await (const piece of process.stdin) input += piece;
const answers: string[] = [];
for (const code of JSON.parse(input) as string[]) {
  try {
    answers.push(tag(await new AsyncFunction(`'use strict'; return (${code});`)()));
  } catch (error) {
    answers.push(`throws ${(error as Error).name}`);
  }
}
process.stdout.write(JSON.stringify(answers));
