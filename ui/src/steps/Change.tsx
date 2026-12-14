import { Fragment, useEffect, type ReactNode } from 'react';
import { changedLines, sidesOf, type Part } from '../diff.ts';
import { Act, Fact, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { loadSquare } from '../square.ts';
import { CHANGE, DETAILS } from '../words.ts';

/** Code may break after these signs, so a long address is cut between its parts and never inside a word. */
const soft = (text: string): ReactNode[] =>
  text.split(/(?<=[/(,?&=])/).map((piece, i) => (
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {piece}
    </Fragment>
  ));

/** Lines of code with the changed letters lit. A long line hangs in under its own start. */
function Code({ lines }: { lines: Part[][] }) {
  return (
    <pre className="code">
      {lines.map((parts, n) => (
        <span className="line" key={n}>
          {parts.map(({ text, lit }, i) => (lit ? <mark key={i}>{soft(text)}</mark> : <Fragment key={i}>{soft(text)}</Fragment>))}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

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
  const next = hasReceipt ? CHANGE.receipt : CHANGE.hand;
  const onward = (): void => flow.go(hasReceipt ? 'receipt' : 'hand');
  return (
    <Screen
      place="change"
      status={<Yours>{state.appName}</Yours>}
      ask={CHANGE.ask}
      actions={
        // The main action stays the same button when the patch is saved, so the focus stays on it.
        <>
          <Act main onPress={state.patchSaved ? onward : save}>
            {state.patchSaved ? next : CHANGE.get}
          </Act>
          {state.patchSaved ? null : <Act onPress={onward}>{next}</Act>}
        </>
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
      {changes.map((change) => {
        const { shape, gone, came } = sidesOf(change);
        return (
          <figure className="change" key={`${change.path}:${change.line}`} data-shape={shape} data-more={came.length > gone.length ? 'new' : 'old'}>
            <figcaption>
              <Yours>
                {change.path}:{change.line}
              </Yours>
            </figcaption>
            {/* A line that was only added has no old line beside it, so it gets no empty frame either. */}
            <div className="sides">
              {gone.length > 0 ? (
                <div className="frame side side-old">
                  <p className="side-name">{came.length > 0 ? CHANGE.today : CHANGE.removed}</p>
                  <Code lines={gone} />
                </div>
              ) : null}
              {came.length > 0 ? (
                <div className="frame side side-new">
                  <p className="side-name">{gone.length > 0 ? CHANGE.fixed : CHANGE.added}</p>
                  <Code lines={came} />
                </div>
              ) : null}
            </div>
          </figure>
        );
      })}
      {repair.usesApproximate ? <p className="quiet">{CHANGE.approximate}</p> : null}
      {state.patchSaved ? <p className="quiet">{CHANGE.saved}</p> : null}
    </Screen>
  );
}
