import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { WATCH, day } from '../words.ts';

/** No more changes than this wait on the screen at once. The others come up as these are marked. */
const MOST = 12;

/** A day and the words that stood beside it, or a dash where there was neither. */
function Fact({ fact }: { fact: { date: string | null; words: string } | null }) {
  if (fact === null) return <Yours>-</Yours>;
  return (
    <>
      <strong>
        <Yours>{fact.date === null ? '-' : day(fact.date)}</Yours>
      </strong>
      {fact.words === '' ? null : (
        <p>
          <Yours>{fact.words}</Yours>
        </p>
      )}
    </>
  );
}

/**
 * What our daily read of Atlassian's own pages saw change: what it was, what it is now, Atlassian's words with their
 * link, and when we saw it. It never says that nothing changed. It says which pages we read, and when we last did.
 */
export function Watch({ state, flow, site }: StepProps) {
  const watch = state.watch;
  if (watch === null) return null;
  const waiting = watch.changes.filter(({ status }) => status !== 'seen');
  const shown = [...waiting.slice(0, MOST), ...watch.changes.filter(({ status }) => status === 'seen')];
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
        <table className="frame changes">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr">{WATCH.what}</span>
              </th>
              <th scope="col">{WATCH.was}</th>
              <th scope="col">{WATCH.now}</th>
              <th scope="col">{WATCH.words}</th>
              <th scope="col">{WATCH.saw}</th>
              <th scope="col">
                <span className="sr">{WATCH.seen}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((change) => (
              <tr key={change.id} data-status={change.status === 'seen' ? 'seen' : 'waits'}>
                <th scope="row">
                  <Yours>{change.key}</Yours>
                  <p>
                    <Yours>{change.kind}</Yours>
                  </p>
                </th>
                <td data-label={WATCH.was}>
                  <Fact fact={change.before} />
                </td>
                <td data-label={WATCH.now}>
                  <Fact fact={change.after} />
                </td>
                <td data-label={WATCH.words}>
                  <Yours>{change.words}</Yours>{' '}
                  <button type="button" className="link" onClick={() => site.open(change.url)}>
                    <Yours>{change.url}</Yours>
                  </button>
                </td>
                <td data-label={WATCH.saw}>
                  <Yours>{day(change.observedAt)}</Yours>
                </td>
                <td>
                  {/* Marked by a person. A change that is marked keeps its row, without the button. */}
                  {change.status === 'seen' ? (
                    <span className="seen" role="img" aria-label={WATCH.seen} />
                  ) : (
                    <Act onPress={() => void flow.markSeen(change.id)} disabled={state.busy !== null}>
                      {WATCH.seen}
                    </Act>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {waiting.length > MOST ? (
        <p className="quiet">
          <Yours>+{waiting.length - MOST}</Yours>
        </p>
      ) : null}
      <table className="sources">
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
              <td>
                <Yours>{day(source.lastRead)}</Yours>
              </td>
              <td>
                <Yours>{source.failedAt === null ? '' : day(source.failedAt)}</Yours>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Screen>
  );
}
