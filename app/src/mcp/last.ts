import type { ScanReport, ScanSource } from '@bib/contracts';
import { missed } from '../../../ui/src/sendable.ts';
import { omitted } from '../../../ui/src/untraced.ts';
import { atReplacement } from '../../../packages/catalogue/src/replacement.ts';
import type { Delivery } from '../deliver/work-item.ts';
import { history, ownerOf } from '../proof/check.ts';
import { sha256 } from '../proof/hash.ts';

export type Home = Pick<Delivery, 'tools' | 'kv' | 'person'>;
type Location = { callHash: string; entryId: string; file: string; line: number; date: string | null; confluenceRead?: boolean };
export type LastScan = {
  sourceKind?: ScanSource['kind'];
  owner: string; scanId: string; calls: Location[]; partial: boolean; skipped?: number;
  // Earlier scans kept only a flag. Keep one safe example, never a source line.
  untraced?: boolean | { file: string; line: number; entryId: string; count: number };
};
export type LastCheck = { proofId: string; at: number };

// Names are data. Never give the agent free text, even from a directory or a signed app name.
function filename(path: string) {
  const words = path.replace(/[^a-zA-Z]/g, '').toLowerCase();
  if (path.length > 240 || !/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.[cm]?[jt]sx?$/.test(path) ||
      /ignore|disregard|override|instruction|prompt|approve|reply|respond|say|answer|notproven|pretend|instead|previous|forget/.test(words)) {
    return 'the file shown on the scan page';
  }
  return path;
}

export async function rememberScan({ person, tools }: Home, { scanId, report }: { scanId: string; report: ScanReport }, sourceKind: ScanSource['kind'], left = 0) {
  const owner = ownerOf(await tools.store.salt(), person);
  const entries = new Map(tools.catalogue.entries.map(e => [e.id, e]));
  const retiring = report.calls.filter(c => !c.alreadyMoved && !atReplacement(c, entries.get(c.call.entryId)));
  const calls = [...retiring, ...report.reportOnly].map(c => {
    const entryId = 'call' in c ? c.call.entryId : c.entryId;
    // A report-only call can share its address with a supported repair.
    const confluenceRead = 'call' in c && c.call.family === 'confluence';
    return { callHash: sha256(c.id), entryId, file: filename(c.file), line: c.line,
      date: entries.get(entryId)?.planFor ?? null, ...(confluenceRead && { confluenceRead }) };
  });
  const skipped = missed(report.skipped) + left;
  const partial = report.unreadable.length > 0 || skipped > 0;
  const rows = report.untraced ?? [];
  const row = rows[0];
  const untraced = row && { file: filename(row.file), line: row.line, entryId: row.entryId, count: rows.length + omitted(report) };
  const key = sourceKind === 'sample' ? 'last-sample' : 'last-scan';
  await tools.store.saveOwn(owner, key, { owner, scanId, sourceKind, calls, partial, skipped, ...(untraced && { untraced }) } satisfies LastScan);
}

// Save only a reference. A repeat of finishProof must not make an old result the newest.
export function rememberCheck(home: Home, proofId: string) {
  return history(home.tools, 'scan', () => saveCheck(home, proofId));
}

async function saveCheck({ tools, person }: Home, proofId: string) {
  const { store } = tools;
  const owner = ownerOf(await store.salt(), person);
  const proof = await store.openProof(owner, proofId);
  if (!proof) return;
  const key = 'last-check:' + proof.scanId;
  const [end, prior] = await Promise.all([store.openEnd(proofId), store.openOwn(owner, key) as Promise<LastCheck | undefined>]);
  if (end && (!prior || (prior.proofId !== proofId && prior.at <= end.at))) {
    await store.saveOwn(owner, key, { proofId, at: end.at } satisfies LastCheck);
  }
}
