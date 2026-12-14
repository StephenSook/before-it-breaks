// Runs one function from a set of files in plain Node and gives its answer as tagged JSON.
// Only for our own golden files. This is NOT the sealed box: it has no limits and must never see anybody else's code.
import path from 'node:path';
import ts from 'typescript';
import { tag } from './canonical.mjs';

/** `door` answers one request: `{ method, path, as, body }` in, `{ status, headers, body }` out. */
export async function runFiles({ files, entry, args, door, maxCalls = 400 }) {
  let calls = 0;
  const ask = (request) => {
    if (++calls > maxCalls) throw new Error(`stopped after ${maxCalls} calls`);
    return door(request);
  };
  try {
    const value = await load(files, forgeApi(ask))(entry.file)[entry.fn](...args);
    return { state: 'ok', tagged: JSON.stringify(tag(value)), calls };
  } catch (error) {
    return { state: 'threw', error: `${error.name}: ${error.message}`, calls };
  }
}

/** What the code prints is not part of its answer. */
const QUIET = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

function load(files, forge) {
  const texts = new Map(files.map((file) => [file.path, file.text]));
  const loaded = new Map();
  const open = (file) => {
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    const need = (name) => {
      if (name === '@forge/api') return forge;
      const found = name.startsWith('.') && find(texts, path.posix.join(path.posix.dirname(file), name));
      if (!found) throw new Error(`${name} is not in these files`);
      return open(found);
    };
    new Function('require', 'module', 'exports', 'console', plain(file, texts.get(file)))(need, module, module.exports, QUIET);
    return module.exports;
  };
  return open;
}

const made = new Map();

/** The file as plain CommonJS code. Types are taken out. */
function plain(file, text) {
  const key = `${file}\n${text}`;
  if (!made.has(key)) {
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, allowJs: true };
    made.set(key, ts.transpileModule(text, { fileName: file, compilerOptions }).outputText);
  }
  return made.get(key);
}

const find = (texts, base) => ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js'].map((end) => base + end).find((file) => texts.has(file));

class Route {
  constructor(value) {
    this.value = value;
  }
}

/** Like the `route` tag of `@forge/api`: whole values go into the path, encoded values go after the question mark. */
function route(parts, ...values) {
  let inQuery = false;
  let out = '';
  parts.forEach((part, i) => {
    inQuery ||= /[?#]/.test(part);
    out += part;
    if (i >= values.length) return;
    const value = String(values[i]);
    if (!inQuery && /[?#/\\]|\.\./.test(value)) throw new Error('This value may not go into a path.');
    out += inQuery ? encodeURIComponent(value) : value;
  });
  return new Route(out);
}

function forgeApi(ask) {
  const methods = (as) => ({
    async requestJira(address, init = {}) {
      if (!(address instanceof Route)) throw new Error('An address must come from the route tag.');
      const answer = await ask({ method: init.method ?? 'GET', path: address.value, as, body: init.body });
      return {
        ok: answer.status >= 200 && answer.status < 300,
        status: answer.status,
        json: async () => JSON.parse(answer.body),
        text: async () => answer.body,
      };
    },
  });
  const asUser = () => methods('user');
  const asApp = () => methods('app');
  const api = { asUser, asApp, route, assumeTrustedRoute: (value) => new Route(value) };
  return { __esModule: true, ...api, default: api };
}
