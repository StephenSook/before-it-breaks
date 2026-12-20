import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { OPEN } from '../words.ts';

export function ReceiptItems({ state: { receipts }, flow, site }: StepProps) {
  const { rows, left, say } = receipts ?? { rows: [], left: 0, say: 'Reading receipts...' };
  return (
    <Screen
      place="receipts"
      ask={OPEN.receipts}
      status="From Teamwork Graph, read as you."
      actions={<Act onPress={flow.startAgain}>{OPEN.back}</Act>}
    >
      {rows.length ? (
        <ul className="frame calls" aria-live="polite">
          {rows.map(({ key, word }) => (
            <li className="call" key={key}>
              <button type="button" className="link" onClick={() => site.open(`/browse/${key}`)}><Yours>{key}</Yours></button>
              <strong className="call-result"><Yours>{word}</Yours></strong>
            </li>
          ))}
        </ul>
      ) : left ? null : <p className="none-new" role="status">{say ?? 'No work item has one of our receipts yet.'}</p>}
      {left ? <p className="unread">{left} not shown yet.</p> : null}
    </Screen>
  );
}
