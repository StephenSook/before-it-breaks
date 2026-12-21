import type { Change, Watch as Read } from '../calls.ts';
import { Act, Screen, Yours, soft } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { FILTERS, LISTS, WATCH, clock, day, dayNear } from '../words.ts';
import { FiltersLine, saysOf } from './Filters.tsx';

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

type Source = Read['sources'][number];

/** A list by the name a person knows. */
const nameOf = ({ name }: Source): string => LISTS[name] ?? name;

/**
 * The lists that were read on the newest day, and that day. A list that failed, was not read for two days, or was last
 * read on an older day is not one of them.
 */
function readOf(sources: Source[]): { when: string | null; late: Source[] } {
  const when = sources.map(({ lastRead }) => lastRead.slice(0, 10)).sort().at(-1) ?? null;
  return { when, late: sources.filter(({ lastRead, stale }) => stale || lastRead.slice(0, 10) !== when) };
}

/** Every list with the time it was last read, by names a person knows. It stands in Details. */
export function Lists({ sources }: { sources: Source[] }) {
  return (
    <table className="pages">
      <thead>
        <tr>
          <th scope="col">{WATCH.sources}</th>
          <th scope="col">{WATCH.lastRead}</th>
          <th scope="col">{WATCH.failed}</th>
        </tr>
      </thead>
      <tbody>
        {sources.map((source) => (
          <tr key={source.name} data-stale={source.stale} title={source.stale ? WATCH.old : undefined}>
            <th scope="row">
              <Yours>{nameOf(source)}</Yours>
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
  );
}

/**
 * What our daily read of Atlassian's own lists saw change. The answer comes first: the changes that wait, or since
 * when nothing is new. Under it stands how many lists we read and when, and each list that was not read by its name,
 * so "nothing new" is never said about a list we did not see. The table of all lists is in Details.
 */
export function Watch({ state, flow, site }: StepProps) {
  const watch = state.watch;
  if (watch === null) return null;
  const waiting = watch.changes.filter(({ status }) => status !== 'seen');
  // The ones that wait come first. Marked ones keep a row while there is room.
  const shown = [...waiting, ...watch.changes.filter(({ status }) => status === 'seen')].slice(0, MOST);
  // Only changes that can still be marked count toward the waiting list.
  const behind = Math.max(0, waiting.length - MOST) + (watch.more ?? 0);
  const now = site.now();
  const { when, late } = readOf(watch.sources);
  const today = new Date(now).toISOString().slice(0, 10);
  const saved = state.saved;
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
      details={<Lists sources={watch.sources} />}
    >
      {waiting.length + behind > 0 ? null : watch.since == null ? (
        <p className="none-new">{WATCH.nothingPlain}</p>
      ) : (
        <p className="none-new">
          {WATCH.nothing} <Yours>{dayNear(watch.since, now)}</Yours>.
        </p>
      )}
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
      {watch.dropped ? <p className="quiet">{WATCH.dropped(watch.dropped)}</p> : null}
      {when === null ? null : (
        <p className="quiet lists-read">
          {/* One square for each list. One that was not read with the others is drawn as a thing that is missing. */}
          <span className="lists" aria-hidden="true">
            {watch.sources.map((source) => (
              <i key={source.name} data-read={!late.includes(source)} />
            ))}
          </span>
          {WATCH.lists(watch.sources.length - late.length, watch.sources.length)} {when === today ? WATCH.today : <Yours>{dayNear(when, now)}</Yours>}.
        </p>
      )}
      {late.map((source) => (
        <p key={source.name} className="unread">
          <Yours>{nameOf(source)}</Yours>
          {WATCH.lastReadOn} <Yours>{dayNear(source.lastRead, now)}</Yours>.
        </p>
      ))}
      {/* The person's own saved filters, in one line. The line is the way to them when a change reaches one. */}
      {!flow.readsFilters() ? null : saved.list === null ? (
        <button type="button" className="link filters-line" onClick={() => void flow.toFilters('watch')}>
          {FILTERS.ask}
        </button>
      ) : saved.list.hits.length === 0 ? (
        <p className="quiet">{saysOf(saved.list)[0]}</p>
      ) : (
        <FiltersLine saved={saved} now={now} onPress={() => void flow.toFilters('watch')} />
      )}
    </Screen>
  );
}
