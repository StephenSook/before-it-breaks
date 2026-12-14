import type { Practice } from '../flow.ts';
import { Yours } from '../parts.tsx';
import { PRACTICE, number } from '../words.ts';

/**
 * While Jira catches up with new practice items: what the board's list held before, and what each way to count says
 * now. A way that has not answered has a dash, never a number. Nothing is drawn until the backend has sent either.
 */
export function Ways({ practice }: { practice: Practice | null }) {
  if (!practice || (practice.before === undefined && !practice.seen)) return null;
  const seen = practice.seen ?? null;
  const rows: [string, number | null][] = [
    [PRACTICE.before, practice.before ?? null],
    ...(Object.keys(PRACTICE.ways) as (keyof typeof PRACTICE.ways)[]).map((way): [string, number | null] => [PRACTICE.ways[way], seen?.[way] ?? null]),
  ];
  return (
    <dl className="ways">
      {rows.map(([name, value]) => (
        <div key={name} className="frame way" data-known={value !== null}>
          <dt>{name}</dt>
          <dd>
            <Yours>{value === null ? '-' : number(value)}</Yours>
          </dd>
        </div>
      ))}
    </dl>
  );
}
