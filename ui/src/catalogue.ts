// What the page holds of the catalogue: its entries with the fields a screen shows, and the notices that reach saved
// filters. It takes the two data files and none of the catalogue's own code. That code looks calls up for the backend
// and needs fields that the build leaves out of the page, so it must never run here.
import core from '../../packages/catalogue/data/core.json' with { type: 'json' };
import quiet from '../../packages/catalogue/data/quiet.json' with { type: 'json' };
import type { PageEntry } from './schedule.ts';

export const entries = core.entries as unknown as PageEntry[];
export const quietNotices = quiet;
