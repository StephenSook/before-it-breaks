const { buildSync } = require('esbuild');
const { join } = require('node:path');

// Bundle only the verifier. The website's network loader never enters the app.
module.exports = function bundle() {
  const { outputFiles } = buildSync({
    entryPoints: [join(__dirname, '../src/verify-in-page.ts')],
    loader: { '.wasm': 'base64' },
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    write: false,
  });
  return outputFiles[0].text;
};
