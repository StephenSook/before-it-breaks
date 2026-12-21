import type { Level } from '@bib/contracts';
import type { patchFile } from './patch.ts';

export type Selection = { scanId: string; callId: string; proofId: string; level?: Level; requestId?: string };
export type Patch = ReturnType<typeof patchFile>;
export type PullRecord = {
  number: number; url: string; branch: string; commit: string; patchSha256: string; at: number;
};
/** The open pull request of this patch that the same person opened, from this check or from an earlier one. */
export type Mine = { number: number; url: string; branch: string };
export type Preview = {
  proposalId?: string; preview?: string; until?: number; branch?: string; base?: string; repo?: string;
  patch?: Patch; say: string; refused?: string; mine?: Mine;
};
type Refusal = { refused: string; patch?: Patch; mine?: Mine };
export interface PullCalls {
  previewPull(input: Selection): Promise<Preview>;
  openPull(input: { proposalId: string; patchSha256: string }): Promise<PullRecord | Refusal>;
  pullState(input: { proofId: string }): Promise<(PullRecord & { state: 'open' | 'merged' | 'closed' }) | Refusal>;
}
