// Neither timing nor rate limits came from a live recording.
export const madeUpModes = {
  'rate-limited': { madeUp: true, retryAfterSeconds: 2 },
  slow: { madeUp: true, delayMs: 250 },
} as const;
