import { catalogue } from '@bib/catalogue';
import type { Counted, FilterHit } from '../calls.ts';
import { MOST_COUNTED, type Saved } from '../flow.ts';
import { Act, Fact, Screen, Yours, soft } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { DETAILS, FILTERS, STOP, WATCH, day, dayNear, filtersLeft, filtersLine, filtersSay, number, reachOf, type Reach } from '../words.ts';

type Notice = (typeof catalogue.quiet)[number];

/** An address as a person reads it, without the part that every address starts with. */
const short = (url: string): string => url.replace(/^https:\/\//, '');

/** The day in UTC that a moment lies on. */
const dayOf = (at: number | string): string => new Date(at).toISOString().slice(0, 10);

/** Atlassian's notices that reach at least one of these filters, in the order of the catalogue. */
const noticesFor = (hits: FilterHit[]): Notice[] => catalogue.quiet.filter(({ id }) => hits.some(({ changes }) => changes.includes(id)));

/** The day the first of a filter's notices starts. Null when we hold none of them. */
const startOf = (hit: FilterHit): string | null => catalogue.quiet.filter(({ id }) => hit.changes.includes(id)).map(({ starts }) => starts).sort()[0] ?? null;

/**
 * The first count and the newest one, when they are of different days. Two counts of one day say nothing about time,
 * so then only the newer one stands.
 */
function pairOf({ counts }: FilterHit): { was: Counted | null; now: Counted | null } {
  const [first, last] = [counts[0] ?? null, counts.at(-1) ?? null];
  if (first === null || last === null || counts.length < 2 || dayOf(first.at) === dayOf(last.at)) return { was: null, now: last };
  return { was: first, now: last };
}

/** True when the newest count is lower than the first one and was made on or after the day the limit started. */
function fell(hit: FilterHit): boolean {
  const { was, now } = pairOf(hit);
  const starts = startOf(hit);
  return was !== null && now !== null && starts !== null && now.count < was.count && dayOf(now.at) >= starts;
}

/** How many filters each kind of change reaches. A filter that both reach counts as a search over history. */
export function reached(hits: FilterHit[]): Record<Reach, number> {
  const history = hits.filter((hit) => reachOf(hit) === 'history').length;
  return { history, limits: hits.length - history };
}

/**
 * The one short line about saved filters, for a screen that is about something else: how many are reached, and the
 * day from which. It is the way to their own screen. Nothing is drawn when none is reached or none was read.
 */
export function FiltersLine({ saved, now, onPress }: { saved: Saved; now: number; onPress: () => void }) {
  const hits = saved.list?.hits ?? [];
  const starts = noticesFor(hits).map((notice) => notice.starts).sort()[0];
  if (hits.length === 0 || starts === undefined) return null;
  return (
    <button type="button" className="link filters-line" onClick={onPress}>
      <span>
        {filtersLine(hits.length, dayOf(now) >= starts)} <Yours>{day(starts)}</Yours>.
      </span>
    </button>
  );
}

/** The sentences with the numbers, for the filters as our backend read them. */
export function saysOf(list: NonNullable<Saved['list']>): string[] {
  return filtersSay({ ...reached(list.hits), read: list.read, cut: list.notRead !== 0 });
}

/** One count: the number, set the way a number is on the board, and the day it was counted. */
function Count({ one, now, lower = false }: { one: Counted; now: number; lower?: boolean }) {
  return (
    <span className="tally" data-lower={lower}>
      <b>
        <Yours>{number(one.count)}</Yours>
      </b>
      <Yours>{dayNear(one.at, now)}</Yours>
    </span>
  );
}

/**
 * One filter as one row: a mark for what it searches, its name as the link to it in Jira, and its counts. A solid mark
 * is a search over history, a hollow one a search over links or worklogs. The room of the counts is always there, so
 * nothing moves when a number comes.
 */
function Row({ hit, asking, now, open }: { hit: FilterHit; asking: boolean; now: number; open: (url: string) => void }) {
  const kind = reachOf(hit);
  const pair = pairOf(hit);
  return (
    <li className="call filter" data-kind={kind} data-own={hit.own}>
      <i className="kind" aria-hidden="true" />
      <span className="sr">{FILTERS.kinds[kind]}</span>
      {/* Only Jira's own number goes into the address. A name is never part of a link. */}
      <button type="button" className="link" onClick={() => open(`/issues/?filter=${hit.id}`)}>
        {/* A name of nothing but spaces can not be pressed or read, so then Jira's number stands for it. */}
        <Yours>{hit.name.trim() === '' ? hit.id : hit.name}</Yours>
      </button>
      <span className="tallies" data-state={asking ? 'asking' : pair.now === null ? 'none' : 'counted'}>
        {asking ? <span className="tally-asking">{FILTERS.asking}</span> : null}
        {!asking && pair.was ? <Count one={pair.was} now={now} /> : null}
        {!asking && pair.now ? <Count one={pair.now} now={now} lower={fell(hit)} /> : null}
      </span>
    </li>
  );
}

/**
 * What Atlassian's notice says, in its own words, with the day it starts and the link to it. Of the notice about
 * history only two lines stand here: what the limit is, and what an admin can do about it. The whole notice is in Details.
 */
function Says({ notice, now, open }: { notice: Notice; now: number; open: (url: string) => void }) {
  const lines = notice.words.split('\n');
  const main = lines.filter((line) => !line.startsWith('Frequent users:'));
  return (
    <div className="frame notice">
      <p className="notice-day">
        {dayOf(now) >= notice.starts ? FILTERS.since : FILTERS.from} <Yours>{day(notice.starts)}</Yours>
      </p>
      <div className="notice-words">
        {main.map((line) => (
          <p key={line}>
            <Yours>{line}</Yours>
          </p>
        ))}
        <button type="button" className="link" onClick={() => open(notice.url)}>
          <Yours>{soft(short(notice.url))}</Yours>
        </button>
      </div>
    </div>
  );
}

/**
 * The person's saved filters that a quiet change at Atlassian reaches. First the sentence with the numbers, then the
 * filters themselves, then Atlassian's own words about the change. One button asks Jira for the count of each filter.
 * A count that is lower after the day of the change is said as that, never as caused by it.
 */
export function Filters({ state, flow, site }: StepProps) {
  const { list, counting, says } = state.saved;
  const now = site.now();
  const hits = list?.hits ?? [];
  const shown = hits.slice(0, MOST_COUNTED);
  const rest = hits.slice(MOST_COUNTED);
  const notices = noticesFor(hits);
  const lower = shown.filter(fell);
  // The day the limit started, for the line about a lower count: the earliest start among the filters that fell.
  const started = lower.map(startOf).sort()[0] ?? null;
  const busy = state.busy !== null;
  const canCount = shown.length > 0 && flow.countsFilters();
  // Once every filter in the list has a count of today, counting is no longer the one thing to do next.
  const fresh = shown.every((hit) => dayOf(hit.counts.at(-1)?.at ?? 0) === dayOf(now));
  const count = canCount ? (
    <Act key="count" main={!fresh} onPress={() => void flow.countFilters()} disabled={busy}>
      {FILTERS.count}
    </Act>
  ) : null;
  const back = (
    <Act key="back" main={!canCount || fresh} onPress={flow.leaveFilters} disabled={busy}>
      {WATCH.back}
    </Act>
  );
  return (
    <Screen
      place="filters"
      status="Before It Breaks"
      ask={FILTERS.ask}
      actions={canCount && !fresh ? [count, back] : [back, count]}
      details={
        list === null ? undefined : (
          <dl>
            {notices.map((notice) => (
              <Fact key={notice.id} name={`${DETAILS.source}, ${notice.id}`}>
                <span className="notice-all">
                  <Yours>{notice.words}</Yours>
                </span>
                <span className="quiet">
                  {DETAILS.readOn} <Yours>{day(notice.readAt)}</Yours>
                </span>
              </Fact>
            ))}
            {shown.length > 0 ? (
              <Fact name={FILTERS.count}>
                {DETAILS.approximate} {FILTERS.kept}
                {rest.length > 0 ? ` ${FILTERS.firstTen}` : ''}
              </Fact>
            ) : null}
            {rest.length > 0 ? (
              <Fact name={FILTERS.more}>
                <ul className="calls">
                  {rest.map((hit) => (
                    <Row key={hit.id} hit={hit} asking={false} now={now} open={site.open} />
                  ))}
                </ul>
              </Fact>
            ) : null}
          </dl>
        )
      }
    >
      {list === null ? (
        state.busy?.what === 'filters' ? <p className="quiet">{state.busy.slow ? STOP.slow : FILTERS.reading}</p> : null
      ) : (
        <>
          <p className="none-new filters-say" data-hit={hits.length > 0}>
            {saysOf(list).join(' ')}
          </p>
          {list.notRead === 0 ? null : <p className="unread">{filtersLeft(list.notRead)}</p>}
          {shown.length > 0 ? (
            <ul className="frame calls filters">
              {shown.map((hit) => (
                <Row key={hit.id} hit={hit} asking={counting === hit.id} now={now} open={site.open} />
              ))}
            </ul>
          ) : null}
          {rest.length > 0 ? (
            <p className="quiet">
              <Yours>+{number(rest.length)}</Yours>
            </p>
          ) : null}
          {started === null ? null : (
            <p className="fewer">
              {FILTERS.fewer} {FILTERS.started} <Yours>{dayNear(started, now)}</Yours>.
            </p>
          )}
          {says === null ? null : (
            <p className="unread">
              <Yours>{says}</Yours>
            </p>
          )}
          {notices.map((notice) => (
            <Says key={notice.id} notice={notice} now={now} open={site.open} />
          ))}
        </>
      )}
    </Screen>
  );
}
