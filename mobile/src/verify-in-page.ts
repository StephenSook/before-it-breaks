import { approximate, checker, longDay, pullLabel, readReceipt, setProblems, type Report } from '../../web/verify.ts';
import base64 from '../checker/check.wasm';
import keys from '../checker/keys.json';

declare const ReactNativeWebView: { postMessage(message: string): void };

export type Site = {
  record: Report;
  app?: string;
  day?: string;
  pull?: string;
  caution: string;
  problems: string[];
};

function verify(): Site[] | null {
  const receipts: string[] = JSON.parse(document.getElementById('receipts')!.textContent!);
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const check = checker(new WebAssembly.Instance(new WebAssembly.Module(bytes)), keys);
  const rows = receipts.map(receipt => readReceipt(check, receipt));
  // Plain text can also use the base64url alphabet. Let Rust recognize the receipt framing.
  if (rows.every(({ record }) => record.message === 'This receipt is broken or cut short.')) return null;
  const problems = setProblems(rows);
  return rows.map(({ fields, record }, index) => ({
    record,
    app: fields?.app,
    day: record.madeAt === undefined ? undefined : longDay(record.madeAt),
    pull: record.pullRequest && pullLabel(record.pullRequest),
    caution: approximate(record),
    problems: problems[index]!,
  }));
}

try {
  ReactNativeWebView.postMessage(JSON.stringify(verify()));
} catch {
  ReactNativeWebView.postMessage('error');
}
