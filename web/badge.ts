import { CHECKER_URL } from '../packages/contracts/src/index.ts';
import { approximate, pullLabel, type Report } from './verify.ts';

export function badgeUrl(receipt: string) {
  return new URL('/badge.svg?r=' + receipt, CHECKER_URL).href;
}

export function badgeText(record: Report) {
  const { word, shown, madeAt, agedDays, scope, cautions } = record;
  if (!shown || madeAt === undefined) return word;

  // Only the repaired count carries the approximate warning. Never attach it to a fallback.
  const about = approximate(record);
  const count = about ? shown.new : shown.new ?? shown.old ?? shown.counted;
  const number = count?.toLocaleString('en-US');
  const missing = record.pullRequest ? 'COUNT APPROXIMATE' : 'REPAIRED COUNT APPROXIMATE';
  const amount = about ? (number ? 'ABOUT ' + number : missing) : number;
  let result = amount ? word + (about ? ', ' : ' ') + amount : word;
  if (cautions.includes('asked-as-you-not-as-the-app')) {
    // A match as the reader cannot establish a match as the app.
    const asYou = word === 'SAME ANSWER' ? amount ?? 'ASKED' : result;
    result = 'NOT PROVEN AS APP, ' + asYou + ' AS YOU';
  }
  if (scope === 'call') result += ', ONE CALL';
  if (record.pullRequest) result += ', PR ' + pullLabel(record.pullRequest).toUpperCase();
  const day = new Date(madeAt).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
  result += ', ' + day.toUpperCase();
  if (agedDays) result += ', ' + agedDays + (agedDays === 1 ? ' DAY OLD' : ' DAYS OLD');
  return result;
}

export function badgeColor({ word, scope, cautions, agedDays }: Report) {
  if (word === 'SAME ANSWER') {
    return scope === 'code' && !cautions.length && agedDays === 0 ? '#f5ece8' : '#ffc454';
  }
  return word === 'NOT PROVEN' ? '#ffc454' : '#ff1207';
}
