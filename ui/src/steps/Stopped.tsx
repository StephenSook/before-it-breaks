import { useState } from 'react';
import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { CallsOnly } from './CallsOnly.tsx';
import { Ways } from './Ways.tsx';
import { FIND, NEXT, NO_INPUT, PRACTICE, STOP, WATCH, tooManyPoints } from '../words.ts';

/** The journey can't go on until the person does one thing. Each stop has its own sentence and one next step. */
export function Stopped({ state, flow, site }: StepProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const stop = state.stop;
  if (stop === null) return null;
  const place = `${state.stage}:stop:${stop.kind}`;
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
              {practice === null ? STOP.retry : practice.made >= 60 ? PRACTICE.wait : PRACTICE.finish}
            </Act>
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
          <Act main onPress={flow.startAgain}>
            {NEXT['other-app']}
          </Act>
        }
      />
    );
  }
  // No board that can test the repair, or a check that would cost too much: practice items are the way on.
  const ask = stop.kind === 'no-input' ? NO_INPUT[stop.none] : tooManyPoints(stop.pointsEstimate, stop.limit);
  // Opened outside a space, the page first reads which spaces can take the items. Nothing is made by that.
  const spaces = state.spaces;
  const chosen = spaces?.list.find(({ projectId }) => projectId === picked) ?? spaces?.list[0];
  const into = site.project?.id ?? chosen?.projectId;
  const nowhere = site.project === null && spaces !== null && spaces.list.length === 0;
  return (
    <Screen
      place={place}
      ask={ask}
      actions={
        nowhere ? (
          <Act main onPress={flow.startAgain}>
            {NEXT['other-app']}
          </Act>
        ) : (
          <>
            <Act main onPress={() => void (into === undefined ? flow.findSpaces() : flow.addPractice(into))} disabled={state.busy !== null}>
              {NEXT.practice}
            </Act>
            {/* Said beside the button, before the press that makes the items. */}
            {into === undefined ? null : <p className="cost">{PRACTICE.notices}</p>}
          </>
        )
      }
    >
      {site.project === null && spaces !== null && spaces.list.length > 0 ? (
        <fieldset className="frame calls">
          <legend className="sr">{PRACTICE.pick}</legend>
          {spaces.list.map((space) => (
            <label key={space.projectId} className="call">
              <input type="radio" name="space" checked={space.projectId === chosen?.projectId} onChange={() => setPicked(space.projectId)} />
              <strong>
                <Yours>{space.name}</Yours>
              </strong>
              <Yours>{PRACTICE.space(space.board, space.items)}</Yours>
            </label>
          ))}
        </fieldset>
      ) : null}
      {nowhere ? (
        <p>
          <Yours>{spaces.why ?? PRACTICE.noSpace}</Yours>
        </p>
      ) : null}
      <CallsOnly state={state} flow={flow} site={site} />
    </Screen>
  );
}
