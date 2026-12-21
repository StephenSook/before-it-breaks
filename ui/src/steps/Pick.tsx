import { useState } from 'react';
import { DotField } from '../DotField.tsx';
import { callOf, countsTotal, nextCallOf, offersCalls, versionOf } from '../flow.ts';
import { Act, Fact, Screen, Yours } from '../parts.tsx';
import { atReplacement, entryOf } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { CallsOnly, callsNeed } from './CallsOnly.tsx';
import { Ways } from './Ways.tsx';
import { DETAILS, FIND, MOVED, NEXT, PICK, PRACTICE, PROVE, REFUSED_NEXT, STOP, USES, VERDICT, board } from '../words.ts';

/** Before anything is asked: which repair, which board, and what it will cost. Or why we did not change the call. */
export function Pick({ state, flow, site }: StepProps) {
  // How many items one square of the board's picture stands for. More than one only on a very big board.
  const [each, setEach] = useState(1);
  const call = callOf(state);
  const where = call ? (
    <>
      <Yours>{state.appName}</Yours>
      <Yours>
        {call.file}:{call.line}
      </Yours>
    </>
  ) : null;

  const version = versionOf(state);
  if (version && 'refused' in version) {
    return (
      <Screen
        place="pick:refused:pull"
        status={where}
        ask={VERDICT['NOT PROVEN']}
        actions={nextCallOf(state)
          ? <Act main onPress={() => void flow.nextCall()}>{FIND.next}</Act>
          : <Act main onPress={flow.startAgain}>{NEXT['other-app']}</Act>}
      >
        <p className="frame say"><Yours>{version.refused}</Yours></p>
      </Screen>
    );
  }

  if (state.repair?.kind === 'refused') {
    const next = REFUSED_NEXT[state.repair.code];
    // We did not change the code, and the two calls can still be compared without it. Where that can be done it is
    // the one way on: its result goes to a work item as well, with the comparison in it.
    const compare = offersCalls(state);
    const typing = callsNeed(state, site).length > 0;
    return (
      <Screen
        place={`pick:refused:${state.repair.code}`}
        status={where}
        ask={PICK.refused}
        actions={
          !compare ? (
            <Act main onPress={() => void flow.next(next)}>
              {NEXT[next]}
            </Act>
          ) : typing ? undefined : (
            <CallsOnly main state={state} flow={flow} site={site} />
          )
        }
      >
        <p className="frame say">{state.repair.message}</p>
        {typing ? <CallsOnly main state={state} flow={flow} site={site} /> : null}
      </Screen>
    );
  }

  if (state.busy || state.input === null) {
    const making = state.busy?.what === 'practice';
    // All 60 are made, and Jira's ways to count them do not all agree yet.
    const lags = making && (state.practice?.made ?? 0) >= 60;
    const ask = lags ? PRACTICE.waiting : making ? PRACTICE.making(state.practice?.made ?? 0) : version || state.busy?.what === 'board' ? PICK.looking : PICK.writing;
    return (
      <Screen place="pick:waiting" status={where} ask={ask}>
        {making ? (
          <>
            <div className="frame plot plot-ahead practice-grid">
              <DotField total={60} lit={state.practice?.made ?? 0} />
            </div>
            {state.practice?.seen ? <Ways practice={state.practice} /> : null}
          </>
        ) : null}
        {state.busy?.slow ? <p>{making ? (lags ? PRACTICE.counting : PRACTICE.slow) : STOP.slow}</p> : null}
      </Screen>
    );
  }

  const cheap = state.options?.cheap;
  const fallback = state.options?.fallback;
  const choice = !call?.alreadyMoved && countsTotal(call) && cheap?.kind === 'patched' && cheap.level === 'cheap' && fallback?.kind === 'patched' && fallback.level === 'fallback';
  const uses = state.scan?.report.otherUses ?? [];
  const [lead, label, size] = board(state.input.label, state.input.items, state.input.pointsEstimate);
  const entry = call ? entryOf(site.entries, call) : undefined;
  const moved = call && (call.alreadyMoved || atReplacement(call, entry));
  return (
    <Screen
      place="pick:ready"
      status={where}
      ask={call?.alreadyMoved ? MOVED.ask : choice ? PICK.ask : PICK.askPlain}
      actions={
        <>
          <Act main onPress={() => void flow.prove()}>{PICK.go}</Act>
          {state.input.searchAgain && <Act onPress={() => void flow.toPick()}>{NEXT.again}</Act>}
        </>
      }
      details={
        <dl>
          <p>{PICK.asYou}</p>
          {uses.length > 0 ? (
            <Fact name={DETAILS.cantFollow}>
              <p>{uses.map((use) => USES[use]).join(', ')}.</p>
              <p>{DETAILS.thenNotProven}</p>
            </Fact>
          ) : null}
          {call ? (
            <Fact name={moved ? DETAILS.newAddress : DETAILS.oldAddress}>
              <code>
                {call.call.method} {call.call.path}
              </code>
            </Fact>
          ) : null}
          {!moved && entry?.replacement ? (
            <Fact name={DETAILS.newAddress}>
              <code>
                {entry.replacement.method} {entry.replacement.path}
              </code>
            </Fact>
          ) : null}
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </dl>
      }
    >
      {state.input.searchNote && <p>{state.input.searchNote}</p>}
      {cheap?.kind === 'refused' && state.level === 'fallback' ? <p>{cheap.message}</p> : null}
      {choice ? (
        <fieldset className="choice">
          <legend className="sr">{PICK.ask}</legend>
          <label className="frame option">
            <input type="radio" name="level" checked={state.level === 'cheap'} onChange={() => flow.setLevel('cheap')} />
            <span>{PICK.fast}</span>
          </label>
          <label className="frame option">
            <input type="radio" name="level" checked={state.level === 'fallback'} onChange={() => flow.setLevel('fallback')} />
            <span>{PICK.every}</span>
          </label>
        </fieldset>
      ) : null}
      {call?.alreadyMoved && !state.input.args.length ? <p>{PICK.asYou}</p> : <p>
        {lead}{' '}
        <strong>
          <Yours>{label}</Yours>
        </strong>
        : {size}
      </p>}
      {/* The board we will ask, a square for each item. None is lit, because nothing has been asked yet. */}
      {state.input.items > 0 ? (
        <div className="frame plot plot-ahead">
          <DotField total={state.input.items} lit={0} onScale={setEach} />
        </div>
      ) : null}
      {each > 1 ? <p className="quiet">{PROVE.scale(each)}</p> : null}
    </Screen>
  );
}
