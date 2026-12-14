import { gunzipSync } from 'node:zlib';

/** Every value in the storage of a test, opened again, so that a test can look for words in it. */
export function openedTexts(dump: string): string[] {
  return (JSON.parse(dump) as [string, string][]).map(([key, text]) => {
    const value = JSON.parse(text) as string | { text: string };
    return `${key} ${typeof value === 'string' ? value : gunzipSync(Buffer.from(value.text, 'base64')).toString('utf8')}`;
  });
}
