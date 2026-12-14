import { useState } from 'react';
import { headline, heldBack } from '../flow.ts';
import { Act, Fact, Screen, Yours } from '../parts.tsx';
import { entryNamed, entryOf } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { DETAILS, FIND, STOP, clock, counted, day, notSent } from '../words.ts';

/** No more lines than this are drawn above the call. A longer file fades out at the top. */
const LINES_MOST = 48;

/**
 * The file as its lines, down to the one line that stops. Every mark is a line that is there: a call on line 21 has
 * twenty lines above it. Nothing is drawn below, because the page does not hold the rest of the file.
 */
function Lines({ file, line, code }: { file: string; line: number; code: string }) {
  const above = Math.max(0, Math.min(line - 1, LINES_MOST));
  return (
    <div className="frame lines" data-cut={line - 1 > LINES_MOST}>
      <div className="lines-above" aria-hidden="true">
        {Array.from({ length: above }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <p className="call lines-lit">
        <Yours>
          {file}:{line}
        </Yours>
        <code>{code}</code>
      </p>
    </div>
  );
}

/** What the scan found: how many calls stop and where, with every file accounted for. */
export function Find({ state, flow, site }: StepProps) {
  const [ticked, setTicked] = useState<string[]>([]);
  if (state.scan === null) return <Screen place="find:reading" ask={FIND.reading} status={<Yours>{state.appName}</Yours>}>{state.busy?.slow ? <p>{STOP.slow}</p> : null}</Screen>;

  const { report } = state.scan;
  const chosen = report.calls.find((call) => call.id === state.callId);
  const entry = chosen ? entryOf(site.entries, chosen) : undefined;
  const skipped = [...report.skipped, ...state.left];
  const repairable = report.calls.length > 0;
  const named = report.reportOnly;
  const clean = !repairable && named.length === 0;
  const held = heldBack(state.left);

  return (
    <Screen
      place="find:found"
      status={<Yours>{state.appName}</Yours>}
      ask={headline(report, site.entries, site.now(), state.gone, held)}
      actions={
        !repairable ? (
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
                {skipped.map(({ path, why }) =>
                  state.held.includes(path) ? (
                    <li key={path}>
                      <label className="call">
                        <input type="checkbox" checked={ticked.includes(path)} onChange={() => setTicked(ticked.includes(path) ? ticked.filter((one) => one !== path) : [...ticked, path])} />
                        <Yours>
                          {path}: {why}
                        </Yours>
                      </label>
                    </li>
                  ) : (
                    <li key={path}>
                      <Yours>
                        {path}: {why}
                      </Yours>
                    </li>
                  ),
                )}
              </ul>
              {state.held.length > 0 ? (
                <>
                  <p>{DETAILS.held}</p>
                  <Act onPress={() => void flow.sendAnyway(ticked)} disabled={ticked.length === 0}>
                    {DETAILS.sendTicked}
                  </Act>
                </>
              ) : null}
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
      {report.calls.length === 1 && chosen ? <Lines file={chosen.file} line={chosen.line} code={`${chosen.call.method} ${chosen.call.path}`} /> : null}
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
              <Yours>{day(entryOf(site.entries, call)?.planFor ?? '')}</Yours>
            </label>
          ))}
        </fieldset>
      ) : null}
      {named.length > 0 ? (
        <>
          <ul className="frame calls named">
            {named.map((call) => {
              const known = entryNamed(site.entries, call.entryId);
              return (
                <li key={call.id} className="call">
                  <Yours>
                    {call.file}:{call.line}
                  </Yours>
                  <span className="addresses">
                    <code>
                      {call.method} {call.path}
                    </code>
                    {/* Atlassian's own new address, when it has given one. We have no repair that moves the code to it. */}
                    {known?.replacement ? (
                      <code className="to" aria-label={`${DETAILS.newAddress}: ${known.replacement.method} ${known.replacement.path}`}>
                        {known.replacement.method} {known.replacement.path}
                      </code>
                    ) : null}
                  </span>
                  <Yours>{day(known?.planFor ?? '')}</Yours>
                </li>
              );
            })}
          </ul>
          <p>{FIND.noRepair[named.length === 1 ? 0 : 1]}</p>
        </>
      ) : null}
      {held > 0 && !(clean && report.unreadable.length === 0) ? <p>{notSent(held)}</p> : null}
      {clean && (report.unreadable.length > 0 || held > 0) ? <p>{FIND.notClean}</p> : null}
      {clean && report.filesRead === 0 ? <p>{FIND.noCodeWhy}</p> : null}
      <p className="quiet">{counted(report.filesRead, skipped.length, report.unreadable.length)}</p>
    </Screen>
  );
}
