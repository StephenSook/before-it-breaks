// Sizes that the host, the thread and the box all keep to. The limits a caller can make tighter are in limits.ts.

/** Characters in a path, with its query. */
export const MAX_PATH = 8_192;
/** Characters in a verb. The longest real one has 7. */
export const MAX_METHOD = 16;
/** An answer from Jira larger than this does not go into the box. */
export const MAX_ANSWER_BYTES = 10_000_000;
/** All answers of one run together. */
export const MAX_ANSWERS_BYTES = 40_000_000;
/** Refusals in one record. Room for a write in every call, and as much again for everything else. A full record ends the run. */
export const MAX_REFUSALS = 500;
/** Promises that failed with nobody to catch them, at the same moment. One is enough to end a run. */
export const MAX_UNCAUGHT = 1_000;
/** Characters in one question about a language, like a text to compare. */
export const MAX_LANGUAGE_TEXT = 200_000;
/** Calls to Jira that run at the same time. */
export const MAX_CALLS_AT_ONCE = 4;

/** Everything in a question counts, in bytes. */
export const questionBytes = ({ method, path, body }: { method: string; path: string; body: string | null }): number =>
  Buffer.byteLength(method) + Buffer.byteLength(path) + (body === null ? 0 : Buffer.byteLength(body));

/**
 * The headers of an answer that the code can see. Others are different in every answer, like the id of the request, or
 * tell a played-back answer from a live one, like its length. And some sign somebody in.
 */
export const ANSWER_HEADERS: readonly string[] = ['content-type', 'retry-after', 'link', 'sunset', 'deprecation'];

/** Everything in an answer counts, in bytes. */
export const answerBytes = ({ headers, body }: { headers: Record<string, string>; body: string }): number =>
  Object.entries(headers).reduce((sum, [name, value]) => sum + name.length + Buffer.byteLength(value), Buffer.byteLength(body));
