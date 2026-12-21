import { Fragment, useEffect, useRef, useState } from 'react';
import { DotField } from '../DotField.tsx';
import { groupCalls, headline, heldBack, stopsOf, type Reported } from '../flow.ts';
import { Act, Fact, Screen, Seconds, Yours } from '../parts.tsx';
import { entryNamed, entryOf } from '../schedule.ts';
import { noticeDay } from '../notice-day.ts';
import { addressDetails, omitted } from '../untraced.ts';
import { missed, unread } from '../sendable.ts';
import type { StepProps } from '../site.ts';
import { AGENT, DETAILS, FIND, MOVED, OPEN, STOP, UNTRACED, VERDICT, clock, counted, day, notSent } from '../words.ts';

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

/** How long the files stand there lit, once they are read, before the result takes their place. */
const READ_SHOWN_MS = 600;

/**
 * The wait for a scan, drawn as what is being read: one square for each file. Nothing here is made up. While the page
 * knows no number, the frame waits and shows the seconds that have really passed. With the files of a folder it shows
 * one empty square for each file that went. When the answer comes, the files that were read light up, and the ones
 * that were skipped stay empty. There is no bar and no percent, because the scan tells us nothing while it runs.
 */
function Reading({ state, site, flow }: StepProps) {
  const since = useRef(site.now()).current;
  const report = state.scan?.report ?? null;
  const total = report ? report.filesFound : state.sending;
  return (
    <Screen place="find:reading" ask={FIND.reading} status={<Yours>{state.appName}</Yours>}
      actions={state.sweep && <Act onPress={flow.backToRepositories}>{OPEN.back}</Act>}>
      <div className="frame plot reading" data-state={total === null ? 'waiting' : report ? 'read' : 'sent'}>
        {total === null ? <Seconds since={since} now={site.now} /> : <DotField total={total} lit={report ? report.filesRead : 0} />}
      </div>
      <p className="reading-says">
        {report ? counted(report.filesRead, missed(report.skipped) + missed(state.left), report.unreadable.length) : state.sending === null ? null : FIND.sent(state.sending)}{' '}
        {report === null && total !== null ? <Seconds since={since} now={site.now} /> : null}
      </p>
      {state.busy?.slow ? <p>{STOP.slow}</p> : null}
    </Screen>
  );
}

/** The scan: its wait, then what it found. The files that were read are shown lit for a moment before the result. */
export function Find(props: StepProps) {
  const read = props.state.scan !== null;
  // True from the start of a wait until its answer has been seen. A screen that opens on a result never waits.
  const [waited, setWaited] = useState(!read);
  useEffect(() => {
    if (!read) return setWaited(true);
    if (!waited) return undefined;
    // A person who asked for less motion gets the result at once.
    if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return setWaited(false);
    const shown = setTimeout(() => setWaited(false), READ_SHOWN_MS);
    return () => clearTimeout(shown);
  }, [read, waited]);
  return read && !waited ? <Found {...props} /> : <Reading {...props} />;
}

/** What the scan found: how many calls stop and where, with every file accounted for. */
function Found({ state, flow, site }: StepProps) {
  const [ticked, setTicked] = useState<string[]>([]);
  if (state.scan === null) return null;

  const { report } = state.scan;
  const chosen = report.calls.find((call) => call.id === state.callId);
  const entry = chosen ? entryOf(site.entries, chosen) : undefined;
  const skipped = [...report.skipped, ...state.left];
  const repairable = report.calls.length > 0;
  const { retiring, paging, moved } = groupCalls(report.calls, site.entries);
  const mixed = retiring.length + report.reportOnly.length > 0;
  const sections = [
    { calls: retiring, legend: FIND.pick, title: false },
    { calls: paging, legend: MOVED.paging, title: mixed },
    { calls: moved, legend: MOVED.title, title: mixed || paging.length > 0 },
  ];
  const named: Reported[] = report.reportOnly;
  // The calls that share a reason stand together, so the reason is said once. The ones with no reason come first.
  const groups = new Map<string, Reported[]>();
  for (const call of named) groups.set(call.reason?.message ?? '', [...(groups.get(call.reason?.message ?? '') ?? []), call]);
  const grouped = [...groups].sort(([a], [b]) => Number(a !== '') - Number(b !== ''));
  const untraced = report.untraced ?? [];
  const more = omitted(report);
  const clean = !repairable && named.length === 0 && !untraced.length;
  const held = heldBack(state.left);

  return (
    <Screen
      place="find:found"
      agent={site.agent && { ready: site.agent, label: AGENT.scan, prompt: state.sample ? AGENT.sample : AGENT.own }}
      status={<Yours>{state.appName}</Yours>}
      ask={headline(report, site.entries, site.now(), state.gone, held, unread(state.left))}
      actions={
        <>
          {repairable ? (
            <Act main onPress={() => void flow.toPick()}>
              {state.scan.pullRequest ? FIND.check : FIND.choose}
            </Act>
          ) : !state.sweep && <Act main onPress={flow.startAgain}>{FIND.other}</Act>}
          {state.sweep && <Act main={!repairable} onPress={flow.backToRepositories}>{OPEN.back}</Act>}
        </>
      }
      details={
        <dl>
          {chosen && retiring.includes(chosen) ? (
            <Fact name={DETAILS.source}>
              {entry && entry.dates.length > 0 ? (
                entry.dates.map((date, n) => (
                  <p key={n}>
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
      {chosen?.call.which === '4' ? (
        <p><Yours>{FIND.position(report.calls.indexOf(chosen) + 1, report.calls.length)}</Yours> {FIND.epic}</p>
      ) : null}
      {sections.map(({ calls, legend, title }) => calls.length === 0 ? null : (
        <Fragment key={legend}>
          {title ? <p className="named-why">{legend}</p> : null}
          {calls === paging ? <p>{calls.every((call) => call.call.family === 'search') ? MOVED.firstPage : MOVED.token}</p> : null}
          {report.calls.length === 1 && chosen ? <Lines file={chosen.file} line={chosen.line} code={`${chosen.call.method} ${chosen.call.path}`} /> : (
            <fieldset className="frame calls">
              <legend className="sr">{legend}</legend>
              {calls.map((call) => {
                const result = call.alreadyMoved ? undefined : state.results.get(call.id);
                const sample = state.sample && (call.file === 'src/no-epic.js' || call.file === 'src/backlog.js');
                return (
                  <label key={call.id} className="call">
                    <input type="radio" name="call" checked={call.id === state.callId} onChange={() => flow.choose(call.id)} />
                    <Yours>
                      {call.file}:{call.line}
                    </Yours>
                    {sample ? (
                      <strong>{call.call.which === '4' ? FIND.noEpic : FIND.backlog}</strong>
                    ) : (
                      <code>
                        {call.call.method} {call.call.path}
                      </code>
                    )}
                    {calls === retiring ? <Yours>{day(entryOf(site.entries, call)?.planFor ?? '')}</Yours> : null}
                    {result ? <strong className="call-result">{VERDICT[result]}</strong> : null}
                  </label>
                );
              })}
            </fieldset>
          )}
        </Fragment>
      ))}
      {grouped.map(([why, calls]) => (
        <section className="named-group" key={why}>
          {/* Why we can only name them: the sentence of the engine, word for word, or our own line when it sent none. */}
          <p className="named-why">{why === '' ? FIND.noRepair[calls.length === 1 ? 0 : 1] : <Yours>{why}</Yours>}</p>
          <ul className="frame calls named">
            {calls.map((call) => {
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
                  <Yours>{day(stopsOf(call, site.entries) ?? '')}</Yours>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {untraced.length > 0 && (
        <section className="named-group">
          <p className="named-why">{UNTRACED.why[untraced.length + more === 1 ? 0 : 1]}</p>
          <ul className="frame calls named">
            {untraced.map(({ file, line, path }) => (
              <li className="call" key={`${file}:${line}:${path}`}>
                <Yours>{file}:{line}</Yours>
                <span className="addresses">
                  <code>{path}</code>
                  {addressDetails(site.entries, path).map(({ method, date, choices }) => (
                    <Fragment key={method}>
                      <Yours>{method} {date ? noticeDay(date) : UNTRACED.noDate}</Yours>
                      {choices.map(next => <code key={next} className="to" aria-label={`${DETAILS.newAddress}: ${next}`}>{next}</code>)}
                    </Fragment>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          {more > 0 && <p>{UNTRACED.more(more)}</p>}
        </section>
      )}
      {held > 0 && !(clean && report.unreadable.length === 0) ? <p>{notSent(held)}</p> : null}
      {clean && (report.unreadable.length > 0 || held > 0 || unread(skipped) > 0) ? <p>{FIND.notClean}</p> : null}
      {clean && report.filesRead === 0 ? <p>{FIND.noCodeWhy}</p> : null}
      <p className="quiet">{counted(report.filesRead, missed(skipped), report.unreadable.length)}</p>
    </Screen>
  );
}
