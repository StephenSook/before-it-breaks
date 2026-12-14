import type { Tagged } from '@bib/contracts';

// The one number that a person sees for an answer: the total, or how long the list is.

/** The place of the first number that equals Jira's own total. The names lead there, from the outside in. */
export function totalAt(answer: Tagged, total: number): string[] | null {
  const waiting: { value: Tagged; at: string[] }[] = [{ value: answer, at: [] }];
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const { value, at } = next;
    if (value[0] === 'n' && value[1] === String(total)) return at;
    if (value[0] === 'o') for (const [name, inner] of value[1]) waiting.push({ value: inner, at: [...at, name] });
  }
  return null;
}

function under(answer: Tagged, at: readonly string[]): Tagged | undefined {
  let value: Tagged | undefined = answer;
  for (const name of at) value = value?.[0] === 'o' ? value[1].find(([one]) => one === name)?.[1] : undefined;
  return value;
}

/** Null when the answer has no number there. Then the page says that the total is missing. */
export function shownOf(answerText: string | undefined, at: readonly string[] | null): number | null {
  if (answerText === undefined) return null;
  const answer = JSON.parse(answerText) as Tagged;
  if (at === null) return answer[0] === 'n' ? Number(answer[1]) : answer[0] === 'a' ? answer[1].length : null;
  const value = under(answer, at);
  return value?.[0] === 'n' && Number.isFinite(Number(value[1])) ? Number(value[1]) : null;
}
