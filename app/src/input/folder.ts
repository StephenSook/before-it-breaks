import type { ScanReport, SourceFile } from '@bib/contracts';
import { FILE_LIMIT_COUNT, FOLDER_LIMIT_BYTES } from '../../../ui/src/files.ts';
import { FILE_LIMIT_BYTES, isCode, KEY_REASON, whyNotByName, whyNotByText } from '../../../ui/src/sendable.ts';
import { InputError } from './errors.ts';
import { validPath } from './paths.ts';

export interface LoadedFiles {
  files: SourceFile[];
  found: number;
  skipped: ScanReport['skipped'];
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const isTest = (path: string) => /(?:^|\/)(?:tests?|__tests__|__mocks__|e2e|cypress|fixtures)\/|\.(?:test|spec|stories)\.[^/]*$/i.test(path);
const fits = (count: number, bytes: number) => count <= FILE_LIMIT_COUNT && bytes <= 1_000_000;

function appOf(path: string, apps: Set<string>): string | undefined {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
    const folder = path.slice(0, at);
    if (apps.has(folder)) return folder;
  }
  return apps.has('') ? '' : undefined;
}

/** Both doors use the page's rules. Keep only the reason for a file we leave out. */
export class FileList {
  private readonly seen = new Set<string>();
  private readonly files: SourceFile[] = [];
  private readonly skipped: ScanReport['skipped'] = [];
  private readonly sizes = new Map<string, number>();
  private readonly apps = new Set<string>();
  private bytes = 0;
  private oversized = false;

  /** With `asked`, the page has shown the person each file that may hold a key, and only ticked ones came along. */
  constructor(private readonly prefix = '', private readonly asked = false) {}

  has(path: string): boolean {
    return this.seen.has(path);
  }

  add(path: string, data: string | Uint8Array | undefined, size: number, link = false): void {
    const relative = path.slice(this.prefix.length);
    if (!path.startsWith(this.prefix) || !validPath(relative) || this.seen.has(path)) throw new InputError('bad-folder');
    this.seen.add(path);

    const skip = (why: string) => { this.skipped.push({ path, why }); };
    if (link) return skip('A link');
    if (/(^|\/)(?:vendor|vendored|third[-_]party)\//i.test(relative)) return skip('Vendored code');
    // A Connect descriptor locates an app even though it is not source for the engine.
    if (!this.asked && !isTest(relative) && /(^|\/)(manifest\.yml|atlassian-connect\.json)$/i.test(relative)) {
      this.apps.add(path.slice(0, Math.max(0, path.lastIndexOf('/'))));
    }
    const named = whyNotByName(relative, 0);
    const mayGo = named === undefined || (this.asked && named === KEY_REASON);
    if (!mayGo) return skip(named);
    if (size > FILE_LIMIT_BYTES) {
      if (isCode(relative)) this.oversized = true;
      return skip('Over 200 KB');
    }
    if (data === undefined) throw new InputError('broken');
    let text: string;
    try {
      text = typeof data === 'string' ? data : decoder.decode(data);
    } catch {
      return skip('Not UTF-8 text');
    }
    if (text.includes('\0')) return skip('Not a text file');
    const held = this.asked ? undefined : whyNotByText(text);
    if (held) return skip(held);
    this.bytes += size;
    this.sizes.set(path, size);
    if (!fits(this.sizes.size, this.bytes)) {
      if (this.asked) throw new InputError('too-big');
      // Continue counting. An app's manifest can come after its last source file.
      this.files.length = 0;
      return;
    }
    this.files.push({ path, text });
  }

  /** Only a repository that overflowed needs a second pass over the same download. */
  narrow(base: string) {
    if (fits(this.sizes.size, this.bytes)) return;
    const counts = { found: this.seen.size, eligible: this.sizes.size, bytes: this.bytes, skipped: this.skipped.length };
    const omit = (drop: (path: string) => boolean, why: string) => {
      for (const [path, size] of this.sizes) {
        if (!drop(path)) continue;
        this.sizes.delete(path);
        this.bytes -= size;
        this.skipped.push({ path, why });
      }
    };
    omit(path => isTest(path.slice(this.prefix.length)), 'A test, left out because this repository is big');
    if (!fits(this.sizes.size, this.bytes) && this.apps.size) {
      omit(path => appOf(path, this.apps) === undefined, "Outside the app's folder");
    }
    if (!fits(this.sizes.size, this.bytes) || ![...this.sizes.keys()].some(isCode)) {
      const examples = new Set<string>();
      for (const path of this.sizes.keys()) {
        if (!isCode(path)) continue;
        const folder = appOf(path, this.apps);
        if (!folder || folder.length > 200 || folder + '/' === this.prefix) continue;
        examples.add(base + folder.split('/').map(encodeURIComponent).join('/'));
        if (examples.size === 3) break;
      }
      const hint = examples.size ? ', like ' + [...examples].join(' or ') : '';
      throw new InputError('too-big', 'This repository is too big to read at once, so paste the address of a smaller folder' + hint + '.', counts);
    }
    // The first pass checked these exact bytes and retained the names in archive order.
    const selected = this.sizes.entries();
    return {
      include: (path: string) => this.sizes.has(path),
      visit: (path: string, data: Uint8Array | undefined) => {
        const entry = selected.next().value;
        if (!entry || entry[0] !== path || !data || entry[1] !== data.byteLength) throw new InputError('broken');
        this.files.push({ path: entry[0], text: decoder.decode(data) });
      },
    };
  }

  finish(): LoadedFiles {
    const files = this.files;
    if (this.prefix && !this.asked && !this.seen.size) throw new InputError('not-found');
    if (files.length + this.skipped.length !== this.seen.size) throw new InputError('broken');
    if (!files.some(file => isCode(file.path))) throw new InputError(this.oversized ? 'too-big' : 'no-code');
    return { files, found: this.seen.size, skipped: this.skipped };
  }
}

/** The picker may supply its top folder name separately. Keep it in the returned paths. */
export function loadFolder(files: unknown, pickedRoot?: string): LoadedFiles {
  if (!Array.isArray(files) || (pickedRoot !== undefined && (!validPath(pickedRoot) || pickedRoot.includes('/')))) {
    throw new InputError('bad-folder');
  }
  const list = new FileList(pickedRoot === undefined ? '' : pickedRoot + '/', true);
  // Measure the startScan envelope and JSON escaping, including files we later skip.
  let bytes = Buffer.byteLength(JSON.stringify({ source: { kind: 'files', files: [] } }));
  for (const [index, file] of files.entries()) {
    if (!file || typeof file.path !== 'string' || typeof file.text !== 'string' || Object.keys(file).length !== 2) {
      throw new InputError('bad-folder');
    }
    const { path, text } = file;
    if (path.length + text.length > FOLDER_LIMIT_BYTES) throw new InputError('too-big');
    bytes += Buffer.byteLength(JSON.stringify({ path, text })) + (index ? 1 : 0);
    if (bytes > FOLDER_LIMIT_BYTES) throw new InputError('too-big');
    list.add(path, text, Buffer.byteLength(text));
  }
  return list.finish();
}

export function manifestFolders(files: readonly SourceFile[]): string[] {
  const folders = new Set<string>();
  for (const { path } of files) {
    const slash = path.lastIndexOf('/');
    if (/^manifest\.ya?ml$/i.test(path.slice(slash + 1))) folders.add(slash < 0 ? '.' : path.slice(0, slash));
  }
  return [...folders].sort();
}

/** Files belong to their nearest manifest. Keep the original paths and commit for delivery. */
export function selectApp<T extends LoadedFiles>(input: T, folder: string): T {
  const folders = manifestFolders(input.files);
  if (!folders.includes(folder)) throw new InputError('bad-folder');
  const inside = (path: string, root: string) => root === '.' || path.startsWith(root + '/');
  const nested = folders.filter(other => other !== folder && inside(other, folder));
  const skipped = [...input.skipped];
  const files = input.files.filter(({ path }) => {
    if (inside(path, folder) && !nested.some(sub => inside(path, sub))) return true;
    skipped.push({ path, why: 'Outside the chosen app' });
    return false;
  });
  if (!files.some(file => isCode(file.path))) throw new InputError('no-code');
  return { ...input, files, skipped };
}
