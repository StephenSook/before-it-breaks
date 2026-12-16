import { CHECKER_URL } from '../packages/contracts/src/index.ts';
import type { Report } from './verify.ts';

export function badgeUrl(receipt: string) {
  return new URL('/badge.svg?r=' + receipt, CHECKER_URL).href;
}

export function badgeText({ word, shown, madeAt }: Report) {
  if (!shown || madeAt === undefined) return word;
  const day = new Date(madeAt).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
  const count = shown.new ?? shown.old ?? shown.counted;
  const result = count === null ? word : word + ' ' + count.toLocaleString('en-US');
  return result + ', ' + day.toUpperCase();
}
