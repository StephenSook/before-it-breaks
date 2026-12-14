// Every place where Forge starts our code. These names are the handlers in `manifest.yml`.
export { page } from './resolvers/index.ts';
export { work } from './queue/index.ts';
export { watch } from './watch/index.ts';
export { checkCalls, checkRepair, getProof, getRepair, proposeWork } from './mcp/index.ts';
