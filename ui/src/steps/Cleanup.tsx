import { Act, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { PRACTICE } from '../words.ts';

type Props = Pick<StepProps, 'state' | 'flow'>;

export function Remove({ state, flow }: Props) {
  if (!state.practice || state.practice.removed) return null;
  return (
    <Act onPress={() => void flow.removePractice()} disabled={state.busy !== null}>
      {state.busy?.what === 'practice' ? PRACTICE.removing : PRACTICE.remove}
    </Act>
  );
}

export function Cleanup({ state: { practice } }: Pick<Props, 'state'>) {
  if (!practice) return null;
  const { removed, kept, note } = practice;
  return (
    <div className="cleanup">
      {note || removed ? <p className="quiet">{note ?? (removed && PRACTICE.removed(removed.removed, removed.left))}</p> : null}
      {kept?.length ? (
        <ul className="frame calls kept">
          {kept.map(({ key, why }) => (
            <li key={key} className="call">
              <strong><Yours>{key}</Yours></strong>
              <Yours>{why}</Yours>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
