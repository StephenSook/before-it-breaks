// Looks for text that must not be in the repo: banned characters and private words.

const withoutZeros = (bytes) => Buffer.from(bytes.filter((byte) => byte !== 0));

/** The text in these bytes, or nothing when they hold something else than text. */
function plainText(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  // eslint-disable-next-line no-control-regex
  return text && !/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text) ? text : undefined;
}

/**
 * Turns a file into text that can be searched. `hides` says it is a text file
 * in a form where every second byte is zero, or with zero bytes between its
 * letters. Words in there are easy to miss, so the checks refuse such a file.
 * In a picture or another binary file the plain words are still searched.
 */
export function readBytes(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { binary: false, hides: true, text: bytes.toString('utf16le') };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const pairs = Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2))).swap16();
    return { binary: false, hides: true, text: pairs.toString('utf16le') };
  }
  if (!bytes.includes(0)) return { binary: false, hides: false, text: bytes.toString('utf8') };
  const rest = withoutZeros(bytes);
  const text = plainText(rest);
  if (text !== undefined) return { binary: false, hides: true, text };
  return { binary: true, hides: false, text: `${bytes.toString('latin1')}\0${rest.toString('latin1')}` };
}

// Long dashes and curly quotes, as characters or as web page codes.
const BANNED = /[\u2012-\u2015\u2018-\u201f]|&(?:n|m)dash;|&[lr][sd]quo;/gi;

const BOM = /^\ufeff/;

function linesOf(text, matches) {
  const lines = [];
  let line = 1;
  let at = 0;
  for (const index of matches) {
    for (; at < index; at += 1) if (text.charCodeAt(at) === 10) line += 1;
    if (lines.at(-1) !== line) lines.push(line);
  }
  return lines;
}

const places = (pattern, text) => linesOf(text, Array.from(text.matchAll(pattern), (match) => match.index));

/** The line numbers that hold a banned character. */
export const findBanned = (text) => places(BANNED, text);

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/**
 * Reads a private list. One entry a line: plain text (no letter or digit may
 * touch it), `~text` (found anywhere), `re:pattern`, or a `#` comment.
 * An error names the line number and never the text.
 */
export function readPrivateList(name, text) {
  const parts = [];
  text.replace(BOM, '').split(/\r?\n/).forEach((raw, index) => {
    const entry = raw.trim();
    if (!entry || entry.startsWith('#')) return;
    let source;
    if (entry.startsWith('re:')) source = entry.slice(3);
    else if (entry.startsWith('~')) source = literal(entry.slice(1));
    else source = `(?<![a-z0-9])${literal(entry)}(?![a-z0-9])`;
    let matchesNothing;
    try {
      matchesNothing = source !== '' && !new RegExp(source, 'i').test('');
    } catch {
      matchesNothing = false;
    }
    if (!matchesNothing) throw new Error(`the ${name} list has a broken entry on line ${index + 1}`);
    parts.push(`(?:${source})`);
  });
  const pattern = parts.length ? new RegExp(parts.join('|'), 'gi') : undefined;
  return { name, size: parts.length, find: (body) => (pattern ? places(pattern, body) : []) };
}

/** Marks that writing tools leave in commit messages. */
const MARKS = [
  [/^\s*co-?authored-by\s*:/im, 'a co-author line'],
  [/^\s*(?:assisted|generated|written)-by\s*:/im, 'a helper line'],
  [/\bgenerated with\b/i, 'a "generated with" line'],
  [/\u{1f916}/u, 'a robot picture'],
  [/\b(?:claude|anthropic|codex|openai|chatgpt|copilot|gemini)\b/i, 'the name of a writing tool'],
];

export const helperMarks = (message) => MARKS.filter(([pattern]) => pattern.test(message)).map(([, what]) => what);
