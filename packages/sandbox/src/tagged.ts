/// <reference lib="es2024.string" />
// The text that comes back from the box is data from a stranger's side. This checks, on our side, that it is exactly the
// form in the contracts (`Tagged`), and whether it can be compared at all.

/** The reader of this text follows at most 127 lists inside each other. */
const MAX_DEPTH = 127;
const NUMBER = /^(NaN|-?Infinity|-?(0|[1-9]\d*)(\.\d+)?(e[+-]\d+)?)$/;

const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isWholeText = (value: unknown): value is string => typeof value === 'string' && value.isWellFormed();

/** Nothing when the text is not exact. `comparable` is false when any part of it is `["x", "what it was"]`. */
export function checkTagged(text: string): { comparable: boolean } | null {
  let comparable = true;

  const check = (value: unknown, depth: number): boolean => {
    if (!isList(value) || depth > MAX_DEPTH) return false;
    const [kind, inner] = value;
    if (kind === 'z' || kind === 'u') return value.length === 1;
    if (value.length !== 2) return false;
    switch (kind) {
      case 's':
        return isWholeText(inner);
      case 'b':
        return typeof inner === 'boolean';
      case 'n': {
        if (typeof inner !== 'string' || !NUMBER.test(inner)) return false;
        return !Number.isInteger(Number(inner)) || Number.isSafeInteger(Number(inner));
      }
      case 'd': {
        if (typeof inner !== 'string') return false;
        const date = new Date(inner);
        return !Number.isNaN(date.getTime()) && date.toISOString() === inner;
      }
      case 'a':
        return isList(inner) && depth < MAX_DEPTH && inner.every((one) => check(one, depth + 2));
      case 'o': {
        if (!isList(inner) || depth >= MAX_DEPTH) return false;
        const names = new Set<unknown>();
        return inner.every((pair) => {
          if (!isList(pair) || pair.length !== 2 || !isWholeText(pair[0]) || names.has(pair[0])) return false;
          names.add(pair[0]);
          return check(pair[1], depth + 3);
        });
      }
      case 'x':
        comparable = false;
        return isWholeText(inner) && inner !== '';
      default:
        return false;
    }
  };

  try {
    const value: unknown = JSON.parse(text);
    // Written again it must be the same text, so there is one way only to write an answer.
    return check(value, 1) && JSON.stringify(value) === text ? { comparable } : null;
  } catch {
    return null;
  }
}
