// After npm run build, run node scripts/file-accounting.mjs <folder>.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEngine } from '@bib/engine';
import { FILE_LIMIT_COUNT } from '../ui/src/files.ts';
import { FILE_LIMIT_BYTES, whyNotByName, whyNotByText } from '../ui/src/sendable.ts';

// Start with every name, including dot folders, dependencies and links.
function inventory(root) {
  // Recursive readdir can descend into directory links. Only enter real directories.
  const dirs = [''], paths = [];
  while (dirs.length) {
    const dir = dirs.pop();
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir + entry.name;
      if (entry.isDirectory()) dirs.push(path + '/');
      else paths.push(path);
    }
  }
  return paths.sort();
}

// Apply the app's filters before passing source to the built engine. Keep a
// reason even when the entire folder is excluded or the upload limit is hit.
function load(root, paths) {
  const files = [], skipped = [];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let bytes = 0;
  for (const path of paths) {
    const skip = (why, kind = 'skipped') => skipped.push({ path, why, kind });
    const name = join(root, path);
    const info = lstatSync(name);
    const named = whyNotByName(path, 0);
    if (info.isSymbolicLink()) skip('A link');
    else if (!info.isFile()) skip('Not a regular file');
    else if (named) skip(named);
    else if (info.size > FILE_LIMIT_BYTES) skip('Over 200 KB', 'cut-short');
    else if (files.length >= FILE_LIMIT_COUNT) skip('Too many files. We read up to 400.', 'cut-short');
    else if (bytes + info.size > 1_000_000) skip('Upload too large. We read up to 1 MB in all.', 'cut-short');
    else {
      let text;
      try {
        text = decoder.decode(readFileSync(name));
      } catch (error) {
        skip(error.message, 'failed');
        continue;
      }
      const held = whyNotByText(text);
      if (text.includes('\0')) skip('Not a text file', 'failed');
      else if (held) skip(held);
      else {
        files.push({ path, text });
        bytes += info.size;
      }
    }
  }
  return { files, skipped };
}

export function account(paths, report, left = []) {
  const counts = { parsed: 0, skipped: 0, failed: 0, 'cut-short': 0 };
  const missing = new Set(paths);
  const problems = new Set();
  function record(path, kind) {
    if (!missing.delete(path)) problems.add(path);
    counts[kind]++;
  }
  // A file with no findings still needs a positive record from the scanner.
  for (const path of report.readPaths ?? []) record(path, 'parsed');
  for (const { path, kind, why } of [...left, ...report.skipped]) {
    if (!why?.trim() || !['skipped', 'failed', 'cut-short'].includes(kind)) problems.add(path);
    else record(path, kind);
  }
  const unaccounted = [...new Set([...missing, ...problems])].sort();
  const ok = !unaccounted.length && counts.parsed === report.filesRead && paths.length === report.filesFound + left.length;
  return { counts, unaccounted, ok };
}

if (import.meta.main) {
  if (process.argv.length !== 3) {
    console.error('Usage: node scripts/file-accounting.mjs <folder>');
    process.exitCode = 2;
  } else {
    const root = resolve(process.argv[2]);
    const paths = inventory(root);
    const { files, skipped } = load(root, paths);
    const engine = await loadEngine();
    const { counts, unaccounted, ok } = account(paths, engine.scan(files), skipped);
    for (const [bucket, count] of Object.entries(counts)) console.log(bucket.padEnd(12), count);
    console.log('Unaccounted files:', JSON.stringify(unaccounted));
    if (!ok) {
      console.error('File paths or counts do not match the scan.');
      process.exitCode = 1;
    }
  }
}
