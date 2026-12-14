// Looks for text that must not be in the repo: banned characters and private words.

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
