import { notBuilt } from '../not-built.ts';

// The five tools a coding agent can call. They take facts about the code, never the code itself.

export const checkCalls = () => notBuilt('check-calls');
export const getRepair = () => notBuilt('get-repair');
export const checkRepair = () => notBuilt('check-repair');
export const getProof = () => notBuilt('get-proof');
export const proposeWork = () => notBuilt('propose-work');
