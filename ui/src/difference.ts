// The first difference between two answers, read for a person. The engine names the place the way code does,
// for example `next[0].key`. A person is told which item it is. The exact place stays in Details.
import type { FirstDifference } from '@bib/contracts';

export interface Plain {
  /** Which item of a list differs, counted from 1. Null when the place names no item of a list. */
  item: number | null;
  /** Both values as the engine gave them, without the quote marks when both are text. */
  old: string;
  new: string;
}

const isText = (value: string): boolean => value.length >= 2 && value.startsWith('"') && value.endsWith('"');

function unquoted(value: string): string {
  try {
    const read: unknown = JSON.parse(value);
    return typeof read === 'string' ? read : value;
  } catch {
    return value.slice(1, -1);
  }
}

// Group only digits before the decimal point. Keep the exact value, even for large integers.
function grouped(value: string): string {
  return /^-?\d+(?:\.\d+)?$/.test(value) ? value.replace(/^-?\d+/, digits => digits.replace(/\B(?=(\d{3})+$)/g, ',')) : value;
}

/**
 * The engine writes a value that is not in an answer as `undefined` (crates/bib-core/src/canonical.rs). A person reads
 * that it is missing. Text that says "undefined" keeps its quote marks, so it is never taken for this.
 */
export const isAbsent = (value: string): boolean => value === 'undefined';

/**
 * Nothing is added and nothing is guessed. The quote marks go only when both values have them, because then they say
 * nothing. When one value is text and the other is a number, the marks are the difference, so they stay.
 */
export function plainOf(first: FirstDifference): Plain {
  const index = [...first.path.matchAll(/\[(\d+)\]/g)].at(-1)?.[1];
  const both = isText(first.old) && isText(first.new);
  return { item: index === undefined ? null : Number(index) + 1, old: both ? unquoted(first.old) : grouped(first.old), new: both ? unquoted(first.new) : grouped(first.new) };
}
