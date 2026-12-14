import type {
  EntryPoint,
  FirstDifference,
  Need,
  Pins,
  ReasonId,
  RefusalId,
  Result,
  RunRecord,
  SourceFile,
  Tagged,
  Verdict,
  Walk,
} from '@bib/contracts';

export function tag(value: unknown): Tagged;
export function untag(tagged: Tagged): unknown;
export function canonical(tagged: string): { ok: true; text: string } | { ok: false; why: string };
export function firstDifference(a: string, b: string): FirstDifference | null;

export type Rule = (facts: unknown) => { result: Result; reason: ReasonId; say: string } | undefined;
/** One function per rule, in the order they are checked. */
export const RULES: Rule[];
/** `rules` is there for one test: take a rule out, and the golden table must notice. */
export function verdict(pins: Pins, needs: Need[], runs: RunRecord[], walk?: Walk | null, rules?: Rule[]): Verdict;

/** The same shape as the box's door, so a fuller stand-in for Jira can take its place. */
export type Door = (request: {
  method: string;
  path: string;
  as: 'user' | 'app';
  body?: string;
}) => Promise<{ status: number; headers: Record<string, string>; body: string }>;

export type Ran = { state: 'ok'; tagged: string; calls: number } | { state: 'threw'; error: string; calls: number };

/** Plain Node, no limits. Only for our own golden files. */
export function runFiles(input: {
  files: SourceFile[];
  entry: EntryPoint;
  args: unknown[];
  door: Door;
  maxCalls?: number;
}): Promise<Ran>;

export function pretendJira(options: { items: number; short?: number; behind?: number }): {
  door: Door;
  log: { method: string; path: string; as: 'user' | 'app'; status: number }[];
};

/** The reasons to refuse that this code really has. */
export function propertiesOf(files: SourceFile[]): RefusalId[];
