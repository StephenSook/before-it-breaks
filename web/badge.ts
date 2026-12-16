import { CHECKER_URL } from '../packages/contracts/src/index.ts';
import type { Report } from './verify.ts';

export function badgeUrl(receipt: string) {
  return new URL('/badge.svg?r=' + receipt, CHECKER_URL).href;
}

export function badgeText({ word, shown }: Report) {
  if (!shown) return word;
  const count = shown.new ?? shown.old ?? shown.counted;
  return count === null ? word : word + ' ' + count.toLocaleString('en-US');
}
