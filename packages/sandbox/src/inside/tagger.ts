/// <reference lib="es2024.string" />
// This file runs INSIDE the box. The host turns each function here into text, so a function may use only its own names
// and the language itself. Everything it needs from the language is taken before any of the maker's code has run, so a
// maker who changes `Object.keys` or `JSON.stringify` changes nothing here.

/**
 * Turns a value into the exact text that leaves the box (`Tagged` in the contracts). It never calls the maker's code:
 * no getter, no `toJSON`, no Proxy. Whatever can't be told exactly becomes `["x", "what it was"]`.
 *
 * `kind` is the engine's own name for an object ("Map", "Date", "Proxy"), which code can't fake.
 */
export function makeTagger(kind: (value: object) => string, maxLength: number, tooBig: () => never): (value: unknown) => string {
  const uncurry = <A extends unknown[], R>(fn: (...args: A) => R) =>
    Function.prototype.bind.call(Function.prototype.call, fn) as unknown as (self: unknown, ...args: A) => R;
  const { getPrototypeOf, getOwnPropertyDescriptor, ownKeys } = Reflect;
  const { hasOwn, create } = Object;
  const { isInteger, isSafeInteger } = Number;
  const quote = JSON.stringify as (text: string) => string;
  const text = String;
  const isWhole = uncurry(String.prototype.isWellFormed);
  const getTime = uncurry(Date.prototype.getTime);
  const toIso = uncurry(Date.prototype.toISOString);
  const objectProto = Object.prototype;
  const arrayProto = Array.prototype;
  const dateProto = Date.prototype;
  // The reader on the other side follows at most 127 lists inside each other.
  const maxDepth = 120;

  return (root) => {
    let length = 0;
    // No prototype, so nobody can plant a setter on an index.
    const above = create(null) as Record<number, object>;

    const put = (piece: string): string => {
      length += piece.length;
      return length > maxLength ? tooBig() : piece;
    };
    const not = (what: string): string => put(`["x",${quote(what)}]`);

    const value = (v: unknown, depth: number, level: number): string => {
      switch (typeof v) {
        case 'undefined':
          return put('["u"]');
        case 'boolean':
          return put(v ? '["b",true]' : '["b",false]');
        case 'string':
          return isWhole(v) ? put(`["s",${quote(v)}]`) : not('text with half a character in it');
        case 'number':
          if (v === 0 && 1 / v < 0) return put('["n","-0"]');
          if (isInteger(v) && !isSafeInteger(v)) return not('a whole number that is too big to be exact');
          return put(`["n","${text(v)}"]`);
        case 'bigint':
          return not('a BigInt');
        case 'symbol':
          return not('a symbol');
        case 'function':
          return not('a function');
      }
      if (v === null) return put('["z"]');
      const object = v as object;
      const name = kind(object);
      if (name === 'Proxy') return not('a Proxy');
      for (let i = 0; i < level; i++) if (above[i] === object) return not('a value that holds itself');
      if (depth > maxDepth) return not('a value that is nested too deep');
      const proto = getPrototypeOf(object);
      above[level] = object;
      if (name === 'Array' && proto === arrayProto) return list(object as unknown[], depth, level);
      if (name === 'Object' && (proto === objectProto || proto === null)) return record(object, depth, level);
      if (name === 'Date' && proto === dateProto && ownKeys(object).length === 0) {
        const time = getTime(object);
        return time === time ? put(`["d","${toIso(object)}"]`) : not('a date that is not a date');
      }
      if (name === 'Object') return not('an object made by a class');
      const first = name[0];
      return not(first === 'A' || first === 'E' || first === 'I' ? `an ${name}` : `a ${name}`);
    };

    /** A value only, never a getter: running a getter would run the maker's code. */
    const own = (object: object, key: string, depth: number, level: number): string => {
      const found = getOwnPropertyDescriptor(object, key) as PropertyDescriptor;
      if (!hasOwn(found, 'value')) return not('a getter');
      if (!found.enumerable) return not('a hidden name');
      return value(found.value, depth, level);
    };

    const list = (rows: unknown[], depth: number, level: number): string => {
      let out = put('["a",[');
      let there = 0;
      for (let i = 0; i < rows.length; i++) {
        if (i > 0) out += put(',');
        if (hasOwn(rows, i)) {
          there++;
          out += own(rows, text(i), depth + 2, level + 1);
        } else {
          out += put('["u"]');
        }
      }
      if (ownKeys(rows).length !== there + 1) return not('a list that also has names');
      return out + put(']]');
    };

    const record = (object: object, depth: number, level: number): string => {
      const keys = ownKeys(object);
      let out = put('["o",[');
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i] as string | symbol;
        if (typeof key === 'symbol') return not('an object with a symbol for a name');
        if (!isWhole(key)) return not('an object with half a character in a name');
        out += put(`${i > 0 ? ',' : ''}[${quote(key)},`) + own(object, key, depth + 3, level + 1) + put(']');
      }
      return out + put(']]');
    };

    return value(root, 1, 0);
  };
}
