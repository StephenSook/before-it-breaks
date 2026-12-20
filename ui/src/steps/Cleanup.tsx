import { Act, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { PRACTICE } from '../words.ts';

type Props = Pick<StepProps, 'state' | 'flow'>;

/** The way to take the practice items away. `quiet` draws it as plain text, for a screen that has its buttons full. */
export function Remove({ state, flow, quiet = false }: Props & { quiet?: boolean }) {
  if (!state.practice || state.practice.removed) return null;
  const say = state.busy?.what === 'practice' ? PRACTICE.removing : PRACTICE.remove;
  const press = (): void => void flow.removePractice();
  return quiet ? (
    <button type="button" className="act act-quiet" onClick={press} disabled={state.busy !== null}>
      {say}
    </button>
  ) : (
    <Act onPress={press} disabled={state.busy !== null}>
      {say}
    </Act>
  );
}

export function Cleanup({ state: { practice }, countedBefore = false }: Pick<Props, 'state'> & { countedBefore?: boolean }) {
  if (!practice) return null;
  const { removed, kept, note } = practice;
  const summary = countedBefore && removed && removed.left !== 0
    ? PRACTICE.tally(removed.removed, removed.left)
    : note ?? (removed && PRACTICE.removed(removed.removed, removed.left));
  return (
    <div className="cleanup">
      {countedBefore ? <p className="quiet">{PRACTICE.countedBefore}</p> : null}
      {summary ? <p className="quiet">{summary}</p> : null}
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
