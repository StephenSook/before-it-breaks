// Writes the files the box needs at run time: the thread as one file, the engine and its three parts, and the licence.
// The app's build calls buildBox() with the folder that goes along with the app. At run time the app calls
// useBoxFolder() with the same folder.
//
// usage: node packages/sandbox/build.mjs <folder>

import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { BOX_FILES } from './src/parts.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

export async function buildBox(folder) {
  await mkdir(folder, { recursive: true });
  await build({
    absWorkingDir: here,
    entryPoints: ['src/worker.ts'],
    outfile: join(folder, BOX_FILES.worker),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    // The functions in src/inside are sent into the box as text, so they must stay as they are written.
    minify: false,
    keepNames: false,
    banner: { js: '// Holds quickjs-wasi (MIT). Its licence is in box-engine.LICENSE.txt.' },
    logLevel: 'warning',
  });
  const need = createRequire(import.meta.url);
  const copy = (name, to) => copyFile(need.resolve(`quickjs-wasi/${name}`), join(folder, to));
  await copy('quickjs.wasm', BOX_FILES.engine);
  await copy('url.so', BOX_FILES.url);
  await copy('encoding.so', BOX_FILES.encoding);
  await copy('structured-clone.so', BOX_FILES.structuredClone);
  await copyFile(join(need.resolve('quickjs-wasi/package.json'), '..', 'LICENSE'), join(folder, 'box-engine.LICENSE.txt'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.argv[2];
  if (!folder) {
    console.error('usage: node packages/sandbox/build.mjs <folder>');
    process.exit(2);
  }
  await buildBox(resolve(folder));
  console.log(`built the box in ${folder}`);
}
