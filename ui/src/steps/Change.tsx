import { useEffect } from 'react';
import { changedLines } from '../diff.ts';
import { Act, Fact, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { loadSquare } from '../square.ts';
import { CHANGE, DETAILS } from '../words.ts';

/** The repair itself: today's lines beside the repaired lines, and the patch to take away. */
export function Change({ state, flow, site }: StepProps) {
  // The receipt comes next, and its square needs a part that the first screen did not load.
  useEffect(() => void loadSquare(), []);
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  if (repair === null) return null;
  const changes = changedLines(repair.diff);
  const hasReceipt = state.proof?.receipt != null;
  // The file is ready before the click, because the frame only lets a download start straight from one.
  const save = (): void => {
    site.download('before-it-breaks.patch', repair.diff);
    flow.patchWasSaved();
  };
  return (
    <Screen
      place="change"
      status={<Yours>{state.appName}</Yours>}
      ask={CHANGE.ask}
      actions={
        state.patchSaved ? (
          <Act main onPress={() => flow.go(hasReceipt ? 'receipt' : 'hand')}>
            {hasReceipt ? CHANGE.receipt : CHANGE.hand}
          </Act>
        ) : (
          <Act main onPress={save}>
            {CHANGE.get}
          </Act>
        )
      }
      details={
        <dl>
          <Fact name={DETAILS.recipe}>
            <Yours>
              {repair.recipe}, {repair.level}
            </Yours>
          </Fact>
          <Fact name={DETAILS.patch}>
            <Yours>{repair.patchSha256}</Yours>
            <pre>{repair.diff}</pre>
          </Fact>
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </dl>
      }
    >
      {changes.map((change) => (
        <figure className="change" key={`${change.path}:${change.line}`}>
          <figcaption>
            <Yours>
              {change.path}:{change.line}
            </Yours>
          </figcaption>
          <div className="sides">
            <div className="frame side">
              <p className="side-name">{CHANGE.today}</p>
              <pre>{change.gone.join('\n')}</pre>
            </div>
            <div className="frame side">
              <p className="side-name">{CHANGE.fixed}</p>
              <pre>{change.came.join('\n')}</pre>
            </div>
          </div>
        </figure>
      ))}
      {repair.usesApproximate ? <p className="quiet">{CHANGE.approximate}</p> : null}
      {state.patchSaved ? <p className="quiet">{CHANGE.saved}</p> : null}
    </Screen>
  );
}
