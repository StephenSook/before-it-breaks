const { getDefaultConfig } = require('expo/metro-config');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const bundle = require('./scripts/bundle');

// Keep WebAssembly and the site's browser code out of the native JS runtime.
const script = bundle();
const folder = join(__dirname, '.generated');
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'checker.json'), JSON.stringify(script));

const config = getDefaultConfig(__dirname);
config.watchFolders.push(join(__dirname, '../packages/contracts/src'));
module.exports = config;
