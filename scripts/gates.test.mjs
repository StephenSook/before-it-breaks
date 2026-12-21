import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PRACTICE } from '../ui/src/words.ts';

const read = name => readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const { gates, counts } = JSON.parse(read('gates.json'));
const page = read('gates.md');

test('G-29 repeats the warning shown before adding practice items', () => {
  const gate = gates.find(({ id }) => id === 'G-29');
  expect(gate.check).toContain(PRACTICE.notices);
  expect(page).toContain(`## G-29\n\n**${gate.status}.** ${gate.check}`);
});

test('the totals in gates.md and gates.json count the same checks', () => {
  expect(gates.length).toBeGreaterThan(0);
  const totals = Object.fromEntries(Object.keys(counts).map(status => [status, 0]));
  for (const gate of gates) {
    totals[gate.status] += 1;
    if (gate.status === 'PASS') expect(gate.missing, gate.id).toEqual([]);
  }
  expect(totals).toEqual(counts);
  const summary = Object.entries(counts).map(([status, count]) => status + ' ' + count).join(', ');
  expect(page.split('\n').filter(line => line.startsWith('**Counts** '))).toEqual(['**Counts** ' + summary + '.']);
  const headlines = page.split('## G-01')[0];
  expect(headlines).toContain(`**${counts.PASS} proven end to end.`);
  expect(headlines).toContain(`**${counts.FAIL} ${counts.FAIL === 1 ? 'check' : 'checks'} with known misses.`);
  expect(headlines).toContain(`**${counts['NOT YET']} open.`);
});

test('each check has one table row with the right status and parts in and open', () => {
  const rows = page.split('\n').filter(line => line.startsWith('| [G-'));
  expect(rows).toHaveLength(gates.length);
  for (const { id, status, evidence, missing } of gates) {
    const row = rows.find(line => line.startsWith(`| [${id}](#${id.toLowerCase()}) |`));
    expect(row, id).toContain(`| ${status} | ${evidence.length} / ${missing.length} |`);
    expect(page, id).toContain(`## ${id}\n\n**${status}.**`);
  }
});
