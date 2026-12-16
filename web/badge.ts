import { CHECKER_URL } from '../packages/contracts/src/index.ts';
import type { Report } from './verify.ts';

export function badgeUrl(receipt: string) {
  return new URL('/badge.svg?r=' + receipt, CHECKER_URL).href;
}

export function badgeText({ word, shown, message }: Report) {
  // Rust reports NOT PROVEN for both broken input and a signed record with conflicting fields.
  if (!shown) return message === 'This receipt is broken or cut short.' ? 'NOT A RECEIPT' : word;
  const count = shown.new ?? shown.old ?? shown.counted;
  return count === null ? word : word + ' ' + count.toLocaleString('en-US');
}
