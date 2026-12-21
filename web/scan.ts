import { catalogue } from '@bib/catalogue';
import { atReplacement } from '../packages/catalogue/src/replacement.ts';
import type { Entry, SourceFile, RepairOutcome, ScanReport } from '@bib/contracts';
import { addressDetails, omitted } from '../ui/src/untraced.ts';
import { openEngine } from '../packages/engine/src/open.ts';

declare const SAMPLE: SourceFile[];

export interface Finding {
  group: 'retiring' | 'paging' | 'moved';
  location: string;
  address: string;
  day: string | null;
  notices: Pick<Entry['dates'][number], 'source' | 'date'>[];
  id: string | null;
  /** Why this call is only named. Null when we can repair it. */
  why: string | null;
}

type Address = NonNullable<ScanReport['untraced']>[number] & { options: ReturnType<typeof addressDetails> };

export type Reply =
  | { kind: 'list'; findings: Finding[]; untraced: Address[]; more: number; issues: string[]; builtAt: string }
  | { kind: 'repair'; id: string; result: RepairOutcome }
  /** The engine file is here. `open` says whether it is also ready to answer. */
  | { kind: 'engine'; open: boolean }
  | { kind: 'failed' };

async function load() {
  const response = await fetch('/engine.bin', { mode: 'same-origin', credentials: 'omit', redirect: 'error' });
  if (!response.ok || !response.body) throw Error();
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  send({ kind: 'engine', open: false });
  const opened = await openEngine(bytes);
  send({ kind: 'engine', open: true });
  return opened;
}

let engine: ReturnType<typeof load> | undefined;
let files: SourceFile[];
const send = (reply: Reply) => self.postMessage(reply);

// No evaluation of pasted code. Keep one scan in the worker and repair only the selected call.
self.onmessage = async ({ data }: MessageEvent<{ source: string } | { id: string } | { clear: true } | { warm: true }>) => {
  if ('warm' in data) {
    // Ahead of any question. A failure here stays quiet, and the first real question tries again.
    engine ??= load();
    engine.catch(() => { engine = undefined; });
    return;
  }
  try {
    if ('clear' in data) {
      files = [];
      return;
    }
    engine ??= load();
    const rust = await engine;
    if ('id' in data) {
      send({ kind: 'repair', id: data.id, result: rust.repair(files, data.id) });
      return;
    }
    files = data.source ? [{ path: 'pasted.ts', text: data.source }] : SAMPLE;
    const report = rust.scan(files);
    const matched = [...report.calls, ...report.reportOnly].sort((a, b) => a.line - b.line);
    const findings = matched.map((item): Finding => {
      const call = 'call' in item ? item.call : item;
      const entry = catalogue.entries.find(entry => entry.id === call.entryId);
      const group = 'call' in item && item.alreadyMoved ? 'moved'
        : 'call' in item && atReplacement(item, entry) ? 'paging' : 'retiring';
      return {
        group,
        location: item.file + ':' + item.line,
        address: call.method + ' ' + call.path,
        day: group === 'retiring' ? entry?.planFor ?? null : null,
        notices: group === 'retiring' && entry?.datesDisagree ? entry.dates.map(({ source, date }) => ({ source, date })) : [],
        id: 'call' in item ? item.id : null,
        why: 'call' in item ? null : item.reason?.message ?? 'No repair yet.',
      };
    });
    const issues = [
      ...report.skipped.map(item => item.path + ': ' + item.why.replace(/^X\d+: /, '')),
      ...report.unreadable.map(item => item.file + ':' + item.line + ' ' + item.why),
    ];
    const untraced = (report.untraced ?? []).map(row => ({
      ...row, options: addressDetails(catalogue.entries, row.path),
    }));
    send({ kind: 'list', findings, untraced, more: omitted(report), issues, builtAt: catalogue.builtAt });
  } catch {
    send({ kind: 'failed' });
  }
};
