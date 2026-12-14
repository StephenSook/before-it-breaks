import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { feedUrl, specifications } from './sources.ts';

it('reports one complete read from the public specs through the last page', () => {
  const report = JSON.parse(readFileSync(new URL('../../../docs/numbers/c.json', import.meta.url), 'utf8'));
  expect(report.lane).toBe('c');
  expect(report.commit).toMatch(/^[0-9a-f]{40}$/);
  expect(Date.parse(report.measuredAt)).toBeGreaterThan(0);
  const value = (id: string, unit: string) => {
    const matches = report.numbers.filter((row: { id: string }) => row.id === 'watch-' + id);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ runs: 1, unit });
    expect(matches[0].value).toBeGreaterThan(0);
    return matches[0].value as number;
  };
  const limit = Number(new URL(feedUrl).searchParams.get('limit'));
  const requests = value('outside-requests', 'requests');
  expect(requests).toBe(Object.keys(specifications).length + Math.ceil(value('notices', 'notices') / limit));
  expect(requests).toBeLessThanOrEqual(90);
  expect(value('run-ms', 'ms')).toBeLessThan(300000);
  expect(value('peak-mib', 'MiB')).toBeLessThan(512);
  expect(value('state-bytes', 'bytes')).toBeLessThanOrEqual(220 * 1024);
});
