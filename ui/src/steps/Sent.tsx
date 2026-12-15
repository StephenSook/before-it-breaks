import type { More } from '../calls.ts';
import type { Proof } from '../flow.ts';
import { Fact, Yours } from '../parts.tsx';
import { DETAILS, SENT, number } from '../words.ts';

type Facts = NonNullable<More['runStep']['sent']>;

/** A long list of numbers is written out this far. The rest are counted. */
const MOST = 12;
const some = (all: number[]): string => [...all.slice(0, MOST), ...(all.length > MOST ? [SENT.more(all.length - MOST)] : [])].join(', ');

/**
 * What Jira sent for the old address and for the new one, side by side: names, numbers and headers, never a text of an
 * item. It comes with the same two reads that made the verdict. Closed until a person opens it.
 */
export function Sent({ proof }: { proof: Proof }) {
  const [old, fresh] = (['old', 'new'] as const).map((which) => (proof.reads[which] as More['runStep'] | undefined)?.sent);
  if (!old && !fresh) return null;
  const side = (sent: Facts | undefined, name: string, gone: string[] | null) =>
    sent ? (
      <div>
        <h3>{name}</h3>
        <dl>
          {(
            [
              [SENT.status, some(sent.requests.map(({ status }) => status))],
              [SENT.fields, [...sent.fields, ...(sent.others ? [SENT.unknown(sent.others)] : [])].join(', ')],
              ...(gone ? [[SENT.missing, gone.join(', ')]] : []),
              [SENT.rows, number(sent.rows)],
              [SENT.headers, sent.headers.map(({ name: header, value }) => `${header}: ${value ?? SENT.hidden}`).join('\n')],
              [SENT.ms, some(sent.requests.map(({ ms }) => ms))],
              [SENT.hash, sent.hash ?? ''],
            ] as [string, string][]
          ).map(([fact, value]) => (
            <Fact key={fact} name={fact}>
              <Yours>{value || SENT.none}</Yours>
            </Fact>
          ))}
        </dl>
      </div>
    ) : null;
  return (
    <details className="item-fold both-sent">
      <summary>{SENT.open}</summary>
      <div>
        {side(old, DETAILS.oldAddress, null)}
        {side(fresh, DETAILS.newAddress, old && fresh ? old.fields.filter((name) => !fresh.fields.includes(name)) : null)}
      </div>
    </details>
  );
}
