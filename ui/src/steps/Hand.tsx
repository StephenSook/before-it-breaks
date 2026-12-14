import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { HAND, PRACTICE, STOP } from '../words.ts';

/** Where the result goes next: a Jira work item that a person approves, and the patch file. */
export function Hand({ state, flow, site }: StepProps) {
  const { work, practice } = state;
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  const done = work?.at === 'made' || work?.at === 'rejected' || work?.at === 'refused';
  let main;
  if (work?.at === 'proposed') {
    main = (
      <>
        <Act main onPress={() => void flow.approveWork()} disabled={state.busy !== null}>
          {HAND.approve}
        </Act>
        <Act onPress={() => void flow.rejectWork()} disabled={state.busy !== null}>
          {HAND.reject}
        </Act>
      </>
    );
  } else if (done || site.project === null) {
    main = (
      <Act main onPress={flow.startAgain}>
        {HAND.again}
      </Act>
    );
  } else {
    main = (
      <Act main onPress={() => void flow.proposeWork()} disabled={state.busy !== null}>
        {HAND.work}
      </Act>
    );
  }
  return (
    <Screen
      place={`hand:${work?.at ?? 'start'}`}
      status={<Yours>{state.appName}</Yours>}
      ask={HAND.ask}
      actions={
        <>
          {main}
          {repair ? <Act onPress={() => site.download('before-it-breaks.patch', repair.diff)}>{HAND.patch}</Act> : null}
          {practice && !practice.removed ? (
            <Act onPress={() => void flow.removePractice()} disabled={state.busy !== null}>
              {PRACTICE.remove}
            </Act>
          ) : null}
        </>
      }
    >
      {work === null && site.project === null ? <p>{HAND.noSpace}</p> : null}
      {work?.at === 'proposed' ? (
        <p className="frame say">
          <Yours>{work.preview}</Yours>
        </p>
      ) : null}
      {work?.at === 'made' ? (
        <p className="lead">
          {HAND.made[0]} <Yours>{work.key}</Yours>. <Yours>{work.say}</Yours>
          {/* Without our own note of the item, a check can't close it, so then this line would not be true. */}
          {work.say.startsWith('Saved') ? ` ${HAND.made[1]}` : null}
        </p>
      ) : null}
      {work?.at === 'rejected' ? <p className="lead">{HAND.rejected}</p> : null}
      {work?.at === 'refused' ? (
        <p className="lead">
          <Yours>{work.why}</Yours>
        </p>
      ) : null}
      {practice?.removed ? <p className="quiet">{PRACTICE.removed(practice.removed.removed, practice.removed.left)}</p> : null}
      {/* Every practice item that we left where it is, each with the reason, word for word. */}
      {practice?.kept && practice.kept.length > 0 ? (
        <ul className="frame calls kept">
          {practice.kept.map(({ key, why }) => (
            <li key={key} className="call">
              <strong>
                <Yours>{key}</Yours>
              </strong>
              <Yours>{why}</Yours>
            </li>
          ))}
        </ul>
      ) : null}
      {state.busy?.slow ? <p className="quiet">{STOP.slow}</p> : null}
    </Screen>
  );
}
