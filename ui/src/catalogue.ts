// What the page holds of the catalogue: its entries with the fields a screen shows, and the notices that reach saved
// filters. It takes the two data files and none of the catalogue's own code. That code looks calls up for the backend
// and needs fields that the build leaves out of the page, so it must never run here.
import core from '../../packages/catalogue/data/core.json' with { type: 'json' };
import quiet from '../../packages/catalogue/data/quiet.json' with { type: 'json' };
import { unpackEntries } from './pack.ts';
import type { QUIET_FIELDS } from './schedule.ts';

export const entries = unpackEntries(core as unknown as Parameters<typeof unpackEntries>[0]);
export const quietNotices: Pick<(typeof quiet)[number], (typeof QUIET_FIELDS)[number]>[] = quiet;
