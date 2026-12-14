import type { Level, PageCalls } from '@bib/contracts';

export type Selection = { scanId: string; callId: string; proofId: string; level?: Level; requestId?: string };
export type Patch = Awaited<ReturnType<PageCalls['getPatch']>>;
export type PullRecord = {
  number: number; url: string; branch: string; commit: string; patchSha256: string; at: number;
};
export type Preview = {
  proposalId?: string; preview?: string; until?: number; branch?: string; base?: string; repo?: string;
  patch?: Patch; say: string; refused?: string;
};
type Refusal = { refused: string; patch?: Patch };
export interface PullCalls {
  previewPull(input: Selection): Promise<Preview>;
  openPull(input: { proposalId: string; patchSha256: string }): Promise<PullRecord | Refusal>;
  pullState(input: { proofId: string }): Promise<(PullRecord & { state: 'open' | 'merged' | 'closed' }) | Refusal>;
}
