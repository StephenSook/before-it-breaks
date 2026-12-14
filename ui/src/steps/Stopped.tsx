import { Act, Screen } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { CallsOnly } from './CallsOnly.tsx';
import { FIND, NEXT, NO_INPUT, PRACTICE, STOP, tooManyPoints } from '../words.ts';

/** The journey can't go on until the person does one thing. Each stop has its own sentence and one next step. */
export function Stopped({ state, flow, site }: StepProps) {
  const stop = state.stop;
  if (stop === null) return null;
  const place = `${state.stage}:stop:${stop.kind}`;
  if (stop.kind === 'allow' || stop.kind === 'no-reply' || stop.kind === 'failed') {
    const ask = stop.kind === 'allow' ? STOP.allow : stop.kind === 'no-reply' ? STOP.noReply : STOP.failed;
    return (
      <Screen
        place={place}
        ask={ask}
        actions={
          <Act main onPress={() => void flow.retry()}>
            {STOP.retry}
          </Act>
        }
      />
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
  return (
    <Screen
      place={place}
      ask={ask}
      actions={
        site.project ? (
          <Act main onPress={() => void flow.addPractice()}>
            {NEXT.practice}
          </Act>
        ) : (
          <Act main onPress={flow.startAgain}>
            {NEXT['other-app']}
          </Act>
        )
      }
    >
      {site.project ? null : <p>{PRACTICE.noSpace}</p>}
      <CallsOnly state={state} flow={flow} site={site} />
    </Screen>
  );
}
