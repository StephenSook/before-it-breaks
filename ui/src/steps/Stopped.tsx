import { CHECKER_URL } from '@bib/contracts';
import { DotField } from '../DotField.tsx';
import { useState } from 'react';
import { canPractice } from '../flow.ts';
import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { Cleanup, Remove } from './Cleanup.tsx';
import { CallsOnly } from './CallsOnly.tsx';
import { Ways } from './Ways.tsx';
import { FIND, NEXT, NO_INPUT, OPEN, PRACTICE, STOP, TRY_IT, WATCH, tooManyPoints } from '../words.ts';

// The signed receipt from the public sample pull request, never a result for this site.
const receipt = CHECKER_URL + 'AQRkZXYxAE0AIsCPlWoXfYrYxRpBoApr_OlCgD166N0zuDmMkPjxbguCG4x-aQZ5PolrSOZIDj4RKM4jZ88p2J95McflYfoZkr6nZ0YhaQAuRtWkYnNF2sS3sXODA4P-FXjyEDcn4MSU2LxxEItG8QcZJU5ITnzMRiw1EWiK5LjQUac4FLx2kzalS3RtyvoXfdg2SMA9aSUAsJMfdC1d-slSGqt4ecFpgh3eBg0VJPTnkdGqFh3eBg0VJPTnkdGqFh3eBg0VJPTnkdGqFgASIQASIQASIZmxbJHuZbh7EM8f7YBjINwBonXdiW42PgC3Fpwm8pVcTj-UW2uuV14pGlFK3L0XuMDLR3S4eY0AeayGzxEWNUmHM-mGWx6mhGy80tUN7Gys2kab3buBSQg';
const pull = 'https://github.com/StephenSook/backlog-brief/pull/1';

function actionFor(why: string | null): string {
  if (why?.includes('may not add')) return PRACTICE.permission;
  if (why?.includes('may not delete')) return PRACTICE.deletion;
  if (!why || why.includes('no board')) return PRACTICE.noSpace;
  return why;
}

/** The journey can't go on until the person does one thing. Each stop has its own sentence and one next step. */
export function Stopped({ state, flow, site }: StepProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const stop = state.stop;
  if (stop === null) return null;
  const place = `${state.stage}:stop:${stop.kind}`;
  if (stop.kind === 'cleanup') {
    return (
      <Screen place={place} ask={PRACTICE.cleanup} actions={
        <>
          <Remove state={state} flow={flow} />
          <Act main onPress={flow.startAgain}>{NEXT['other-app']}</Act>
        </>
      }>
        <Cleanup state={state} />
      </Screen>
    );
  }
  if (stop.kind === 'allow' || stop.kind === 'no-reply' || stop.kind === 'failed') {
    // The sentence our backend sent says more than the general one, so it is shown word for word.
    const ask = stop.kind === 'allow' ? STOP.allow : stop.kind === 'no-reply' ? STOP.noReply : (stop.say ?? STOP.failed);
    // Practice items that are not all made or not all counted yet: the next press goes on with the same ones.
    const practice = stop.kind === 'failed' && state.practice && !state.practice.ready && !state.practice.removed ? state.practice : null;
    return (
      <Screen
        place={place}
        ask={ask}
        actions={
          <>
            <Act main onPress={() => void flow.retry()}>
              {practice === null || practice.closing ? STOP.retry : practice.made >= 60 ? PRACTICE.wait : PRACTICE.finish}
            </Act>
            {practice && !practice.closing ? <Remove state={state} flow={flow} /> : null}
            {state.stage === 'find' && state.sweep && <Act onPress={flow.backToRepositories}>{OPEN.back}</Act>}
            {/* The saved filters are a side way. A person can leave it without them. */}
            {state.stage === 'filters' ? <Act onPress={flow.leaveFilters}>{WATCH.back}</Act> : null}
          </>
        }
      >
        {practice ? <Ways practice={practice} /> : null}
      </Screen>
    );
  }
  if (stop.kind === 'no-repo') {
    return (
      <Screen
        place={place}
        ask={stop.says ?? FIND.noRepo}
        actions={
          <Act main onPress={state.sweep ? flow.backToRepositories : flow.startAgain}>
            {state.sweep ? OPEN.back : NEXT['other-app']}
          </Act>
        }
      />
    );
  }
  // No board that can test the repair, or a check that would cost too much: practice items are the way on.
  const ask = stop.kind === 'no-input' ? NO_INPUT[state.scan?.pullRequest && stop.none === 'one-page' ? 'pull' : stop.none] : tooManyPoints(stop.pointsEstimate, stop.limit);
  if (!canPractice(state)) {
    return (
      <Screen place={place} ask={ask} actions={
        <>
          <Act main onPress={flow.startAgain}>{NEXT['other-app']}</Act>
          <Remove state={state} flow={flow} />
        </>
      }>
        {state.practice && !state.practice.removed ? <Cleanup state={state} /> : null}
        <CallsOnly state={state} flow={flow} site={site} />
      </Screen>
    );
  }
  const spaces = state.spaces;
  const mine = state.practice;
  if (mine && !mine.removed) {
    return (
      <Screen place={place} ask={PRACTICE.making(mine.made)} actions={
        <>
          {!mine.closing && mine.projectId ? <Act main onPress={() => void flow.addPractice(mine.projectId)}>{PRACTICE.finish}</Act> : null}
          <Remove state={state} flow={flow} />
        </>
      }>
        <p className="lead"><Yours>{mine.name ?? spaces?.list.find(space => space.projectId === mine.projectId)?.name}</Yours></p>
        <div className="frame plot plot-ahead practice-grid"><DotField total={60} lit={mine.made} /></div>
      </Screen>
    );
  }
  const chosen = spaces?.list.find(({ projectId }) => projectId === picked) ?? spaces?.list[0];
  if (!chosen || !spaces) {
    return (
      <Screen
        place={place}
        ask={ask}
        actions={
          <>
            <Act main onPress={() => site.open(receipt)}>{PRACTICE.receipt}</Act>
            <Act onPress={() => site.open(pull)}>{PRACTICE.pull}</Act>
            <Act onPress={flow.startAgain}>{NEXT['other-app']}</Act>
          </>
        }
      >
        <p className="lead">{actionFor(spaces?.why ?? null)}</p>
        <p className="quiet">{PRACTICE.earlier}</p>
        <CallsOnly state={state} flow={flow} site={site} />
      </Screen>
    );
  }
  return (
    <Screen
      place={place}
      ask={state.sample && stop.kind === 'no-input' ? TRY_IT[stop.none] : ask}
      actions={
        <>
          <Act main onPress={() => void flow.addPractice(chosen.projectId)} disabled={state.busy !== null}>
            {NEXT.practice}
          </Act>
          <p className="cost">{PRACTICE.notices}</p>
        </>
      }
    >
      <div className="practice-choice">
        <p className="lead">We add 60 labelled items to <Yours>{chosen.name}</Yours>. One press removes them.</p>
        {spaces.list.length > 1 ? (
          <details>
            <summary className="act">{PRACTICE.change}</summary>
            <fieldset className="frame calls">
              <legend className="sr">{PRACTICE.pick}</legend>
              {spaces.list.map(space => (
                <label key={space.projectId} className="call">
                  <input type="radio" name="space" checked={space.projectId === chosen.projectId} onChange={() => setPicked(space.projectId)} />
                  <strong><Yours>{space.name}</Yours></strong>
                  <Yours>{PRACTICE.space(space.board, space.items)}</Yours>
                </label>
              ))}
            </fieldset>
          </details>
        ) : null}
      </div>
      <div className="frame plot plot-ahead practice-grid">
        <DotField total={60} lit={0} />
      </div>
      <CallsOnly state={state} flow={flow} site={site} />
    </Screen>
  );
}
