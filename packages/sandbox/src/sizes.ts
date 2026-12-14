// Sizes that the host, the thread and the box all keep to. The limits a caller can make tighter are in limits.ts.

/** Characters in a path, with its query. */
export const MAX_PATH = 8_192;
/** Characters in a verb. The longest real one has 7. */
export const MAX_METHOD = 16;
/** An answer from Jira larger than this does not go into the box. */
export const MAX_ANSWER_BYTES = 10_000_000;
/** All answers of one run together. */
export const MAX_ANSWERS_BYTES = 40_000_000;
/** Calls to Jira that run at the same time. */
export const MAX_CALLS_AT_ONCE = 4;

/** Everything in a question counts, in bytes. */
export const questionBytes = ({ method, path, body }: { method: string; path: string; body: string | null }): number =>
  Buffer.byteLength(method) + Buffer.byteLength(path) + (body === null ? 0 : Buffer.byteLength(body));
