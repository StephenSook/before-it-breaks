// Every number a reader sees on our public pages comes from a file of ours. docs/numbers/claims.json says which
// file, and where in it. This works each number out again from its file and says where a page says something else,
// or shows a number that nothing backs.
//
// One claim in the map:
//   { "file": "README.md", "text": "{past} of {apps}", "numbers": { "past": <source>, "apps": <source> } }
// One source:
//   from     the file the number comes from. JSON is read as JSON, any other file as text
//   key      a path in the JSON: `apps`, `proofs[].seconds`, `proofs[repair.result=SAME]`, `numbers[id=x].value.0`
//   take     one (the default: every value the path finds must be the same), count, distinct, min, max or sum
//   find     a pattern with one group, read from the text the key gives, or from the whole file when there is no key
//   times    another source to multiply by, divide another to divide by, percent: true to divide by 100
//   round    near or down
//   as       count (4,641), fixed1 (11.8), word (five), day (14 December 2026) or text

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PLACE = /\{(\w+)\}/g;
const NUMBER = /\d(?:[\d,.]*\d)?/g;

/** Splits `a.b[c.d=e].0` at the dots that are not inside brackets. */
function parts(key) {
  const found = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index <= key.length; index += 1) {
    const sign = key[index];
    if (sign === '[') depth += 1;
    if (sign === ']') depth -= 1;
    if ((sign === '.' && depth === 0) || index === key.length) {
      const read = /^([^[\]]+)((?:\[[^\]]*\])*)$/.exec(key.slice(start, index));
      if (!read || depth !== 0) throw new Error(`the key "${key}" can't be read`);
      found.push({ name: read[1], filters: read[2] ? Array.from(read[2].matchAll(/\[([^\]]*)\]/g), (one) => one[1]) : null });
      start = index + 1;
    }
  }
  return found;
}

function at(item, path) {
  let value = item;
  for (const name of path.split('.')) value = value !== null && typeof value === 'object' ? value[name] : undefined;
  return value;
}

/** `[a.b=c]`, `[a.b!=c]` or `[a.b]`, which keeps an item when a.b is there and not empty. */
function keep(filter) {
  const read = /^([^=!]+?)(!?=)(.*)$/.exec(filter);
  if (!read) return (item) => Boolean(at(item, filter));
  const [, path, sign, value] = read;
  return (item) => (String(at(item, path)) === value) === (sign === '=');
}

/** All values a key finds, and whether the key could find more than one. */
export function walk(root, key) {
  let items = [root];
  let many = false;
  for (const { name, filters } of parts(key)) {
    items = items.map((item) => {
      if (item === null || typeof item !== 'object' || !(name in item)) throw new Error(`has no "${name}"`);
      return item[name];
    });
    if (!filters) continue;
    if (!items.every(Array.isArray)) throw new Error(`"${name}" in "${key}" is not a list`);
    items = items.flat();
    many = true;
    for (const filter of filters.filter(Boolean)) items = items.filter(keep(filter));
  }
  return { items, many };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function take({ items, many }, how = 'one') {
  if (how !== 'one' && !many) throw new Error(`"${how}" needs a list, such as "name[]"`);
  if (how === 'count') return items.length;
  if (how === 'distinct') return new Set(items.map((item) => JSON.stringify(item))).size;
  if (items.length === 0) throw new Error('finds nothing');
  if (how === 'one') {
    const other = items.find((item) => !same(item, items[0]));
    if (other !== undefined) throw new Error(`gives more than one value: ${JSON.stringify(items[0])} and ${JSON.stringify(other)}`);
    return items[0];
  }
  if (how === 'sum') return items.reduce((all, item) => all + number(item), 0);
  if (how === 'min' || how === 'max') return [...items].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).at(how === 'min' ? 0 : -1);
  throw new Error(`"take" can't be "${how}"`);
}

function number(value) {
  const read = typeof value === 'string' ? Number(value.replaceAll(/[,_]/g, '')) : value;
  if (typeof read !== 'number' || !Number.isFinite(read)) throw new Error(`${JSON.stringify(value)} is not a number`);
  return read;
}

function found(text, pattern) {
  if (typeof text !== 'string') throw new Error(`can only look for "${pattern}" in text`);
  const match = new RegExp(pattern).exec(text);
  if (!match || match[1] === undefined) throw new Error(`has no "${pattern}"`);
  return /^-?[\d,_]+(?:\.\d+)?$/.test(match[1]) ? number(match[1]) : match[1];
}

/** The value of one source, before it is written as words. `read` gives a file's text, or undefined. */
export function valueOf(source, read, from) {
  const file = source.from ?? from;
  if (!file) throw new Error('names no file');
  const text = read(file);
  if (text === undefined) throw new Error(`${file} is not in the repository`);
  let value = text;
  if (source.key !== undefined) {
    if (!file.endsWith('.json')) throw new Error(`${file} is not JSON, so it has no key`);
    value = take(walk(JSON.parse(text), source.key), source.take);
  } else if (source.find === undefined) throw new Error('needs a key or a pattern to find');
  if (source.find !== undefined) value = found(value, source.find);
  if (source.times) value = number(value) * number(valueOf(source.times, read, file));
  if (source.divide) value = number(value) / number(valueOf(source.divide, read, file));
  if (source.percent) value = number(value) / 100;
  if (source.round === 'near') value = Math.round(number(value));
  else if (source.round === 'down') value = Math.floor(number(value));
  else if (source.round !== undefined) throw new Error(`"round" can't be "${source.round}"`);
  return value;
}

function whole(value) {
  const read = number(value);
  if (!Number.isInteger(read)) throw new Error(`${read} is not a whole number, so say how to round it`);
  return read;
}

const AS = {
  count: (value) => whole(value).toLocaleString('en-US'),
  fixed1: (value) => number(value).toFixed(1),
  word: (value) => WORDS[whole(value)] ?? `${value}`,
  day: (value) => {
    const day = new Date(String(value));
    if (Number.isNaN(day.getTime())) throw new Error(`${JSON.stringify(value)} is not a day`);
    return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
  },
  text: (value) => String(value),
};

/** A source as words, the way the page writes it. */
export function shown(source, read, from) {
  const as = AS[source.as ?? 'text'];
  if (!as) throw new Error(`"as" can't be "${source.as}"`);
  return as(valueOf(source, read, from));
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const where = (source, from) => `${source.from ?? from} ${source.key ?? source.find}`;
/** What a page could show in place of one {name}, so a changed number can still be found and named. */
const anyValue = (source) => (source?.as === 'day' ? '(\\d{1,2} [A-Z][a-z]+ \\d{4})' : '([0-9A-Za-z](?:[0-9A-Za-z,.]*[0-9A-Za-z])?)');

/** Places in a page that are not words for a reader: code, link targets, raw links and HTML tags. */
function notWords(text) {
  const places = [];
  for (const pattern of [/^```[^\n]*\n[\s\S]*?^```/gm, /`[^`\n]*`/g, /\]\([^)\s]*\)/g, /https?:\/\/[^\s)>"]+/g, /<[^>]*>/g]) {
    for (const match of text.matchAll(pattern)) places.push([match.index, match.index + match[0].length]);
  }
  return places;
}

const inside = (places, index) => places.some(([start, end]) => index >= start && index < end);

function spans(text, words) {
  const found = [];
  for (let at = text.indexOf(words); words && at >= 0; at = text.indexOf(words, at + 1)) found.push([at, at + words.length]);
  return found;
}

/** Checks one claim. Gives the places it covers in its page, and what is wrong with it. */
function checkOne(claim, read, from) {
  const names = Array.from(claim.text.matchAll(PLACE), (match) => match[1]);
  const named = `docs/numbers/claims.json, "${claim.text}" in ${claim.file}`;
  if (/\d/.test(claim.text.replace(PLACE, ''))) return { problems: [`${named} has a number with no source`], count: 0 };
  const missing = names.filter((name) => !claim.numbers?.[name]);
  const spare = Object.keys(claim.numbers ?? {}).filter((name) => !names.includes(name));
  if (!names.length || missing.length || spare.length) {
    return { problems: [`${named} must name a source for each {name}, and only those: ${[...missing, ...spare].join(', ') || 'none named'}`], count: 0 };
  }
  const page = read(claim.file);
  if (page === undefined) return { problems: [`${claim.file} is not in the repository, so "${claim.text}" can't be checked`], count: 0 };

  const values = {};
  const problems = [];
  for (const name of names) {
    try {
      values[name] = shown(claim.numbers[name], read, from);
    } catch (error) {
      problems.push(`${claim.file}: {${name}} in "${claim.text}" has no source: ${where(claim.numbers[name], from)} ${error.message}`);
    }
  }
  const pattern = new RegExp(claim.text.split(PLACE).map((part, n) => (n % 2 ? anyValue(claim.numbers[part]) : escape(part))).join(''), 'g');
  const loose = Array.from(page.matchAll(pattern), (match) => ({ index: match.index, end: match.index + match[0].length, got: match.slice(1) }));
  if (problems.length) return { problems, count: names.length, covers: loose.map(({ index, end }) => [index, end]) };

  // Every place with the shape of the claim must say what the file gives, not just one of them.
  const exact = spans(page, claim.text.replace(PLACE, (_, name) => values[name]));
  if (!exact.length && !loose.length) {
    return { problems: [`${claim.file} no longer says "${claim.text}". Put it back, or change docs/numbers/claims.json`], count: names.length };
  }
  for (const { index, got } of loose) {
    names.forEach((name, n) => {
      if (got[n] !== values[name]) problems.push(`${claim.file}:${lineAt(page, index)} says ${got[n]} where ${where(claim.numbers[name], from)} gives ${values[name]}`);
    });
  }
  return { problems, count: names.length, covers: [...exact, ...loose.map(({ index, end }) => [index, end])] };
}

/**
 * Checks the whole map. `read` gives the text of a file in the repository, or undefined.
 * A page in `whole` may show no number that is not in a claim, or in `notMeasured` with a reason.
 */
export function checkClaims(map, read) {
  const problems = [];
  let count = 0;
  const covered = new Map();
  const cover = (file, places) => covered.set(file, [...(covered.get(file) ?? []), ...places]);
  if (!Array.isArray(map.claims) || !Array.isArray(map.whole) || !Array.isArray(map.notMeasured)) {
    throw new Error('docs/numbers/claims.json needs "whole", "claims" and "notMeasured"');
  }
  for (const claim of map.claims) {
    const one = checkOne(claim, read, claim.from);
    problems.push(...one.problems);
    count += one.count;
    cover(claim.file, one.covers ?? []);
  }
  for (const { file, text, why } of map.notMeasured) {
    const page = read(file);
    const places = page === undefined ? [] : spans(page, text);
    if (!why || !/\d/.test(text ?? '')) problems.push(`docs/numbers/claims.json: "${text}" in ${file} needs a number and a reason why it is not measured`);
    else if (!places.length) problems.push(`${file} no longer says "${text}". Take it out of notMeasured in docs/numbers/claims.json`);
    cover(file, places);
  }
  for (const file of map.whole) {
    const page = read(file);
    if (page === undefined) {
      problems.push(`${file} is in "whole" but not in the repository`);
      continue;
    }
    const skip = [...notWords(page), ...(covered.get(file) ?? [])];
    for (const match of page.matchAll(NUMBER)) {
      if (!inside(skip, match.index)) problems.push(`${file}:${lineAt(page, match.index)} shows ${match[0]} with no source. Add it to docs/numbers/claims.json`);
    }
  }
  return { count, problems };
}
