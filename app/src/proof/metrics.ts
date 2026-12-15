import type { Result, Verdict } from '@bib/contracts';

// The counts that the app's owner sees in the developer console. Each name must be the one registered there, letter for letter.

export const METRICS = ['proof.finished', 'proof.same', 'proof.different', 'proof.not-proven', 'proof.hidden-caught'] as const;
export type MetricName = (typeof METRICS)[number];

const OF_RESULT: Record<Result, MetricName> = { SAME: 'proof.same', DIFFERENT: 'proof.different', 'NOT PROVEN': 'proof.not-proven' };

/** What one finished verdict adds: one finished check, its result, and the hidden item when the check caught it. */
export const metricsOf = ({ result, control }: Pick<Verdict, 'result' | 'control'>): MetricName[] => [
  'proof.finished',
  OF_RESULT[result],
  ...(control === 'caught' ? (['proof.hidden-caught'] as const) : []),
];
