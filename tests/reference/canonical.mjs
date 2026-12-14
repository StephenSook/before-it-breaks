// The exact text of an answer, in JavaScript.
// Tests use this until the Rust version lands, and then both must agree.
//
// A value leaves the sealed box as tagged JSON (the `Tagged` type). The exact text is the same tagged JSON with no
// spaces and with the names inside every object sorted by their UTF-8 bytes. Lists keep their order.

const DEEPEST = 200;

class NotComparable extends Error {}

/** A JavaScript value to its tagged form. Anything we cannot compare becomes `["x", "what it was"]`. */
export function tag(value, parents = []) {
  if (value === undefined) return ['u'];
  if (value === null) return ['z'];
  if (typeof value === 'string') return ['s', value];
  if (typeof value === 'boolean') return ['b', value];
  if (typeof value === 'number') return tagNumber(value);
  if (typeof value !== 'object') return ['x', `a ${typeof value}`];
  if (parents.includes(value)) return ['x', 'a value that holds itself'];
  if (parents.length >= DEEPEST) return ['x', 'a value nested too deep'];
  const inside = [...parents, value];
  if (Array.isArray(value)) return ['a', Array.from(value, (item) => tag(item, inside))];
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? ['x', 'a date that is not valid'] : ['d', value.toISOString()];
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return ['x', `a ${value.constructor?.name ?? 'special object'}`];
  return ['o', Object.keys(value).map((name) => [name, tag(value[name], inside)])];
}

function tagNumber(value) {
  if (Object.is(value, -0)) return ['n', '-0'];
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) return ['x', 'a whole number too big to compare'];
  return ['n', String(value)];
}

/** The tagged form back to a JavaScript value. Only for values that `tag` could hold. */
export function untag(tagged) {
  const [kind, held] = tagged;
  switch (kind) {
    case 'u':
      return undefined;
    case 'z':
      return null;
    case 's':
    case 'b':
      return held;
    case 'n':
      return Number(held);
    case 'd':
      return new Date(held);
    case 'a':
      return held.map(untag);
    case 'o':
      return Object.fromEntries(held.map(([name, inner]) => [name, untag(inner)]));
    default:
      throw new NotComparable(`it holds ${held}`);
  }
}

/** Tagged JSON text to its one exact text, or the reason it has none. */
export function canonical(text) {
  try {
    return { ok: true, text: JSON.stringify(exact(parse(text), 0)) };
  } catch (error) {
    if (error instanceof NotComparable) return { ok: false, why: error.message };
    throw error;
  }
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new NotComparable('it is not valid tagged JSON');
  }
}

function exact(node, depth) {
  if (depth > DEEPEST) throw new NotComparable('it is nested too deep');
  if (!Array.isArray(node)) throw new NotComparable('it is not valid tagged JSON');
  const [kind, held] = node;
  if (kind === 'u' || kind === 'z') return wellMade(node, 1);
  wellMade(node, 2);
  switch (kind) {
    case 's':
      return ['s', cleanText(held)];
    case 'b':
      if (typeof held !== 'boolean') throw new NotComparable('it is not valid tagged JSON');
      return node;
    case 'n':
      return ['n', exactNumber(held)];
    case 'd':
      return ['d', exactDate(held)];
    case 'a':
      if (!Array.isArray(held)) throw new NotComparable('it is not valid tagged JSON');
      return ['a', held.map((item) => exact(item, depth + 1))];
    case 'o':
      return ['o', exactObject(held, depth)];
    case 'x':
      throw new NotComparable(`it holds ${typeof held === 'string' ? held : 'something we do not know'}`);
    default:
      throw new NotComparable('it holds a kind of value we do not know');
  }
}

function wellMade(node, size) {
  if (node.length !== size) throw new NotComparable('it is not valid tagged JSON');
  return node;
}

/** Text with half of a character pair has no UTF-8 bytes, so it has no exact text. */
function cleanText(text) {
  if (typeof text !== 'string') throw new NotComparable('it is not valid tagged JSON');
  if (!text.isWellFormed()) throw new NotComparable('it holds broken text');
  return text;
}

function exactNumber(text) {
  if (['-0', 'NaN', 'Infinity', '-Infinity'].includes(text)) return text;
  const value = Number(text);
  if (typeof text === 'string' && /^-?\d+$/.test(text) && !Number.isSafeInteger(value)) {
    throw new NotComparable('it holds a whole number too big to compare');
  }
  if (typeof text !== 'string' || String(value) !== text) throw new NotComparable('it is not valid tagged JSON');
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new NotComparable('it holds a whole number too big to compare');
  }
  return text;
}

function exactDate(text) {
  const date = new Date(text);
  if (typeof text !== 'string' || Number.isNaN(date.getTime()) || date.toISOString() !== text) {
    throw new NotComparable('it is not valid tagged JSON');
  }
  return text;
}

function exactObject(pairs, depth) {
  if (!Array.isArray(pairs)) throw new NotComparable('it is not valid tagged JSON');
  const names = new Set();
  const out = pairs.map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new NotComparable('it is not valid tagged JSON');
    const name = cleanText(pair[0]);
    if (names.has(name)) throw new NotComparable('it holds one name twice');
    names.add(name);
    return [name, exact(pair[1], depth + 1)];
  });
  return out.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/** The first place two tagged answers differ, for example `issues[3].key`. Null when they are the same. */
export function firstDifference(a, b) {
  const [left, right] = [canonical(a), canonical(b)];
  if (!left.ok || !right.ok || left.text === right.text) return null;
  return compare(JSON.parse(left.text), JSON.parse(right.text), '');
}

// `undefined` here means that there is nothing at this place at all.
function compare(a, b, path) {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a?.[0] === 'a' && b?.[0] === 'a') {
    for (let i = 0; i < Math.max(a[1].length, b[1].length); i++) {
      const found = compare(a[1][i], b[1][i], `${path}[${i}]`);
      if (found) return found;
    }
  }
  if (a?.[0] === 'o' && b?.[0] === 'o') {
    const [left, right] = [new Map(a[1]), new Map(b[1])];
    for (const name of new Set([...left.keys(), ...right.keys()])) {
      const found = compare(left.get(name), right.get(name), path ? `${path}.${name}` : name);
      if (found) return found;
    }
  }
  return { path: path || 'the whole answer', old: shown(a), new: shown(b) };
}

function shown(node) {
  if (node === undefined) return 'not there';
  switch (node[0]) {
    case 'u':
      return 'undefined';
    case 'z':
      return 'null';
    case 's':
      return JSON.stringify(node[1]);
    case 'a':
      return `a list of ${node[1].length}`;
    case 'o':
      return `an object with ${node[1].length} names`;
    default:
      return String(node[1]);
  }
}
