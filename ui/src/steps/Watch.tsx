import type { Change } from '../calls.ts';
import { Act, Screen, Yours, soft } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { WATCH, clock, day } from '../words.ts';

/** No more changes than this are on the screen at once. The others come up as these are marked. */
const MOST = 4;

/** An address as a person reads it, without the part that every address starts with. */
const short = (url: string): string => url.replace(/^https:\/\//, '');

/**
 * One change as one wide row: the call, the day it had struck through, the day it has now set large, Atlassian's own
 * words with their link, the day we saw it, and one button. Only what Atlassian's pages said is drawn. A side with no
 * day gets no day.
 */
function Row({ change, busy, onSeen, open }: { change: Change; busy: boolean; onSeen: () => void; open: (url: string) => void }) {
  const { before, after } = change;
  const seen = change.status === 'seen';
  // A day that did not move is no old day. It is shown once, as the day it is.
  const old = before !== null && before.date !== null && before.date !== after?.date ? before.date : null;
  // Words that were edited are shown struck above the words that stand there now.
  const oldWords = before !== null && before.words !== '' && before.words !== change.words && old === null ? before.words : null;
  return (
    <li className="frame shift" data-status={seen ? 'seen' : 'waits'}>
      <p className="shift-call">
        <strong>
          <Yours>{soft(change.key)}</Yours>
        </strong>
        <Yours>{change.kind}</Yours>
      </p>
      <p className="shift-days">
        {old === null ? null : (
          <del>
            <span className="sr">{WATCH.was} </span>
            <Yours>{day(old)}</Yours>
          </del>
        )}
        <ins data-day={after?.date != null}>
          <span className="sr">{WATCH.now} </span>
          {after?.date != null ? <Yours>{day(after.date)}</Yours> : WATCH.noDate}
        </ins>
      </p>
      <div className="shift-words">
        {oldWords === null ? null : (
          <del>
            <Yours>{oldWords}</Yours>
          </del>
        )}
        <p>
          <Yours>{change.words}</Yours>
        </p>
        <button type="button" className="link" onClick={() => open(change.url)}>
          <Yours>{soft(short(change.url))}</Yours>
        </button>
      </div>
      <p className="shift-saw">
        <span>{WATCH.saw}</span> <Yours>{day(change.observedAt)}</Yours>
      </p>
      <div className="shift-act">
        {/* Marked by a person. A change that is marked keeps its row, without the button. */}
        {seen ? (
          <span className="seen" role="img" aria-label={WATCH.seen} />
        ) : (
          <Act onPress={onSeen} disabled={busy}>
            {WATCH.seen}
          </Act>
        )}
      </div>
    </li>
  );
}

/**
 * What our daily read of Atlassian's own pages saw change. It never says that nothing changed. It says which pages we
 * read, and when we last read each one. With no change to show, that is all the screen holds.
 */
export function Watch({ state, flow, site }: StepProps) {
  const watch = state.watch;
  if (watch === null) return null;
  const waiting = watch.changes.filter(({ status }) => status !== 'seen');
  // The ones that wait come first. Marked ones keep a row while there is room.
  const shown = [...waiting, ...watch.changes.filter(({ status }) => status === 'seen')].slice(0, MOST);
  // Changes that wait behind these, here and at our backend, which sends the newest only.
  const behind = Math.max(0, waiting.length - MOST) + (watch.more ?? 0);
  return (
    <Screen
      place="watch"
      status="Before It Breaks"
      ask={WATCH.ask}
      actions={
        <Act main onPress={() => flow.go('open')}>
          {WATCH.back}
        </Act>
      }
    >
      {shown.length > 0 ? (
        <ul className="shifts">
          {shown.map((change) => (
            <Row key={change.id} change={change} busy={state.busy !== null} onSeen={() => void flow.markSeen(change.id)} open={site.open} />
          ))}
        </ul>
      ) : null}
      {behind > 0 ? (
        <p className="quiet">
          <Yours>+{behind}</Yours>
        </p>
      ) : null}
      <table className="frame pages" data-alone={shown.length === 0}>
        <thead>
          <tr>
            <th scope="col">{WATCH.sources}</th>
            <th scope="col">{WATCH.lastRead}</th>
            <th scope="col">{WATCH.failed}</th>
          </tr>
        </thead>
        <tbody>
          {watch.sources.map((source) => (
            <tr key={source.name} data-stale={source.stale} title={source.stale ? WATCH.old : undefined}>
              <th scope="row">
                <Yours>{source.name}</Yours>
              </th>
              {/* In a narrow window the head of the table is gone, so each time carries its own name there. */}
              <td data-label={WATCH.lastRead}>
                <Yours>
                  {day(source.lastRead)}, {clock(source.lastRead)}
                </Yours>
              </td>
              <td data-label={source.failedAt === null ? undefined : WATCH.failed}>
                <Yours>{source.failedAt === null ? '' : day(source.failedAt)}</Yours>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Screen>
  );
}
