// The host's half of `Intl`. One plain question in, one plain answer out. It takes only the names below, and it never
// hands an object of ours to the box.

import { MAX_LANGUAGE_TEXT } from './sizes.ts';

interface Job {
  type: string;
  method: string;
  locales: string[];
  options: Record<string, string | number | boolean>;
  args: string[];
}

const METHODS: Record<string, readonly string[]> = {
  DateTimeFormat: ['format', 'formatToParts', 'resolvedOptions'],
  NumberFormat: ['format', 'formatToParts', 'resolvedOptions'],
  Collator: ['compare', 'resolvedOptions'],
  PluralRules: ['select', 'resolvedOptions'],
  RelativeTimeFormat: ['format', 'resolvedOptions'],
  ListFormat: ['format', 'resolvedOptions'],
  Date: ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'],
  String: ['toLocaleUpperCase', 'toLocaleLowerCase'],
};
const MAX_KEPT = 50;

export interface Languages {
  ask(job: string): string;
  /** `collator` is the JSON of its locales and options, or empty for the usual one. NaN means: ask the long way to hear what is wrong. */
  compare(collator: string, a: string, b: string): number;
}

/** One for each box, so nothing is shared between two runs. */
export function makeLanguages(): Languages {
  const kept = new Map<string, unknown>();

  const formatter = (type: string, locales: string[], options: object): never => {
    const key = JSON.stringify([type, locales, options]);
    let found = kept.get(key);
    if (found === undefined) {
      const Maker = Intl[type as 'Collator'] as new (l?: string[], o?: object) => unknown;
      found = new Maker(locales, options);
      if (kept.size >= MAX_KEPT) kept.clear();
      kept.set(key, found);
    }
    return found as never;
  };

  const run = ({ type, method, locales, options, args }: Job): unknown => {
    if (!Object.hasOwn(METHODS, type) || !METHODS[type]?.includes(method)) throw new TypeError(`${type}.${method} is not in the sealed box`);
    if (locales.length > 20 || locales.some((one) => !/^[A-Za-z0-9-]{1,100}$/.test(one))) {
      throw new RangeError('Incorrect locale information provided');
    }
    // The box has checked these lengths, so a longer one never gets here from our own code.
    if (args.reduce((n, arg) => n + arg.length, args.length) > MAX_LANGUAGE_TEXT + 10) throw new RangeError('The text is too long for the sealed box');
    if (Object.values(options).some((value) => String(value).length > 100)) throw new RangeError('The option is too long for the sealed box');
    const places = locales.length > 0 ? locales : ['en-US'];
    // Forge runs in UTC. This computer may not.
    const dated = type === 'Date' || type === 'DateTimeFormat' ? { timeZone: 'UTC', ...options } : options;
    const [first = '', second = ''] = args;
    if (type === 'Date') return new Date(Number(first))[method as 'toLocaleString'](places, dated);
    if (type === 'String') return first[method as 'toLocaleUpperCase'](places);
    const made = formatter(type, places, dated);
    if (method === 'resolvedOptions') return (made as Intl.Collator).resolvedOptions();
    switch (type) {
      case 'Collator':
        return (made as Intl.Collator).compare(first, second);
      case 'ListFormat':
        return (made as Intl.ListFormat).format(args);
      case 'RelativeTimeFormat':
        return (made as Intl.RelativeTimeFormat).format(Number(first), second as Intl.RelativeTimeFormatUnit);
      case 'PluralRules':
        return (made as Intl.PluralRules).select(Number(first));
      default:
        return (made as Record<string, (n: number) => unknown>)[method]?.(Number(first));
    }
  };

  return {
    ask(job) {
      try {
        return JSON.stringify({ value: run(JSON.parse(job) as Job) });
      } catch (error) {
        const { name, message } = error as Error;
        return JSON.stringify({ error: name === 'RangeError' ? name : 'TypeError', message: String(message).slice(0, 300) });
      }
    },
    compare(collator, a, b) {
      try {
        const [locales, options] = collator === '' ? [[], {}] : (JSON.parse(collator) as [string[], Job['options']]);
        return run({ type: 'Collator', method: 'compare', locales, options, args: [a, b] }) as number;
      } catch {
        return NaN;
      }
    },
  };
}
