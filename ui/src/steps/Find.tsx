import { headline, heldBack } from '../flow.ts';
import { Act, Fact, Screen, Yours } from '../parts.tsx';
import { entryOf } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { DETAILS, FIND, STOP, clock, counted, day, notSent } from '../words.ts';

/** What the scan found: how many calls stop and where, with every file accounted for. */
export function Find({ state, flow, site }: StepProps) {
  if (state.scan === null) return <Screen place="find:reading" ask={FIND.reading} status={<Yours>{state.appName}</Yours>}>{state.busy?.slow ? <p>{STOP.slow}</p> : null}</Screen>;

  const { report } = state.scan;
  const chosen = report.calls.find((call) => call.id === state.callId);
  const entry = chosen ? entryOf(site.entries, chosen) : undefined;
  const skipped = [...report.skipped, ...state.left];
  const clean = report.calls.length === 0;
  const held = heldBack(state.left);

  return (
    <Screen
      place="find:found"
      status={<Yours>{state.appName}</Yours>}
      ask={headline(report, site.entries, site.now(), state.gone, held)}
      actions={
        clean ? (
          <Act main onPress={flow.startAgain}>
            {FIND.other}
          </Act>
        ) : (
          <Act main onPress={() => void flow.toPick()}>
            {FIND.choose}
          </Act>
        )
      }
      details={
        <dl>
          {chosen ? (
            <Fact name={DETAILS.source}>
              {entry && entry.dates.length > 0 ? (
                entry.dates.map((date) => (
                  <p key={`${date.source}:${date.date}`}>
                    <Yours>
                      {day(date.date)}: {date.words}
                    </Yours>{' '}
                    <button type="button" className="link" onClick={() => site.open(date.url)}>
                      <Yours>{date.url}</Yours>
                    </button>{' '}
                    {DETAILS.readOn} <Yours>{day(date.readAt)}, {clock(date.readAt)}</Yours>
                  </p>
                ))
              ) : (
                <p>{DETAILS.noSource}</p>
              )}
            </Fact>
          ) : null}
          {skipped.length > 0 ? (
            <Fact name={DETAILS.skipped}>
              <ul>
                {skipped.map(({ path, why }) => (
                  <li key={path}>
                    <Yours>
                      {path}: {why}
                    </Yours>
                  </li>
                ))}
              </ul>
            </Fact>
          ) : null}
          {report.unreadable.length > 0 ? (
            <Fact name={DETAILS.unreadable}>
              <ul>
                {report.unreadable.map(({ file, line, why }) => (
                  <li key={`${file}:${line}`}>
                    <Yours>
                      {file}:{line}: {why}
                    </Yours>
                  </li>
                ))}
              </ul>
            </Fact>
          ) : null}
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </dl>
      }
    >
      {report.calls.length === 1 && chosen ? (
        <p className="frame call">
          <Yours>
            {chosen.file}:{chosen.line}
          </Yours>
          <code>
            {chosen.call.method} {chosen.call.path}
          </code>
        </p>
      ) : null}
      {report.calls.length > 1 ? (
        <fieldset className="frame calls">
          <legend className="sr">{FIND.pick}</legend>
          {report.calls.map((call) => (
            <label key={call.id} className="call">
              <input type="radio" name="call" checked={call.id === state.callId} onChange={() => flow.choose(call.id)} />
              <Yours>
                {call.file}:{call.line}
              </Yours>
              <code>
                {call.call.method} {call.call.path}
              </code>
            </label>
          ))}
        </fieldset>
      ) : null}
      {held > 0 && !(clean && report.unreadable.length === 0) ? <p>{notSent(held)}</p> : null}
      {clean && (report.unreadable.length > 0 || held > 0) ? <p>{FIND.notClean}</p> : null}
      {clean && report.filesRead === 0 ? <p>{FIND.noCodeWhy}</p> : null}
      <p className="quiet">{counted(report.filesRead, skipped.length, report.unreadable.length)}</p>
    </Screen>
  );
}
              <Yours>{day(entryOf(site.entries, call)?.planFor ?? '')}</Yours>
