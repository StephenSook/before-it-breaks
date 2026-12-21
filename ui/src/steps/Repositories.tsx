import { useState } from 'react';
import type { RepositoryResult } from '@bib/contracts';
import type { Flow, Sweep } from '../flow.ts';
import { Act, Screen, Yours } from '../parts.tsx';
import { hasPassed } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { OPEN, UNTRACED, REPOSITORIES as words } from '../words.ts';

/** Dated findings first, then undated findings. Keep push order for ties and unread repositories. */
function group(result?: RepositoryResult) {
  if (!result || 'error' in result || !result.count) return 2;
  return result.earliest ? 0 : 1;
}

function Results({ sweep, flow, now }: { sweep: Sweep; flow: Flow; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const { projects, results, problem } = sweep;
  const rows = projects.map((project, index) => ({ project, index, result: results.get(project) }));
  const clean = rows.filter(({ result }) => result && 'count' in result && !result.count && !result.moved && !result.untraced && !result.partial);
  const visible = rows.filter(row => !clean.includes(row));
  visible.sort(({ result: a }, { result: b }) => {
    if (a && 'earliest' in a && a.earliest && b && 'earliest' in b && b.earliest) return a.earliest.localeCompare(b.earliest);
    return group(a) - group(b);
  });
  if (expanded) visible.push(...clean);

  return (
    <>
      {visible.length > 0 && (
        <div className="frame repositories">
          <table>
            <thead className="quiet">
              <tr>
                <th scope="col">{words.repo}</th>
                <th scope="col">{words.calls}</th>
                <th scope="col">{words.stops}</th>
                <th scope="col"><span className="sr">{OPEN.check}</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ project, result, index }) => (
                <tr key={project}>
                  <th scope="row">
                    <Yours>{project}</Yours>
                    {result && 'commit' in result && <code className="quiet">{result.commit.slice(0, 8)}</code>}
                  </th>
                  {!result ? (
                    <td colSpan={3} className="quiet">{problem ? words.stopped : index === results.size ? words.reading : words.waiting}</td>
                  ) : 'error' in result ? (
                    <td colSpan={3}>{result.error === 'network' || result.error === 'timeout' ? words.unreadable : words[result.error]}</td>
                  ) : (
                    <>
                      <td>
                        <Yours>{words.retiring(result.count)}</Yours>
                        {result.moved ? <p><Yours>{words.moved(result.moved)}</Yours></p> : null}
                        {result.untraced && <p>{UNTRACED.title}</p>}
                        {result.partial && <p className="quiet">{words.partial}</p>}
                      </td>
                      <td>{result.earliest ? <Yours>{words.date(result.earliest, hasPassed(result.earliest, now))}</Yours> : result.count ? words.undated : null}</td>
                      <td>{(result.count > 0 || !!result.moved || result.untraced) && <Act disabled={!problem && results.size < projects.length} onPress={() => void flow.checkRepository(project)}>{words.check}</Act>}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {clean.length > 0 && (
        <button type="button" className="act act-more act-quiet" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {words.none(clean.length)}
        </button>
      )}
    </>
  );
}

export function Repositories({ state: { sweep }, flow, site }: StepProps) {
  const total = sweep?.projects.length ?? 0;
  return (
    <Screen place={total ? 'repositories:results' : 'repositories'} status={total && sweep ? <Yours>{sweep.owner}</Yours> : null}
      ask={total ? words.results : words.title}
      actions={total ? <Act onPress={flow.startAgain}>{OPEN.back}</Act> : null}>
      {!total && (
        <form className="typed" onSubmit={event => {
          event.preventDefault();
          void flow.sweep(new FormData(event.currentTarget).get('owner') as string);
        }}>
          <label>
            {words.owner}
            <input name="owner" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={!!sweep?.listing} />
          </label>
          <p>{words.scope}</p>
          <div className="own-row">
            <Act main submit disabled={!!sweep?.listing}>{words.find}</Act>
            <Act onPress={flow.startAgain}>{OPEN.back}</Act>
          </div>
        </form>
      )}
      {sweep?.problem && <p className="problem" role="alert">{sweep.problem}</p>}
      {sweep && (
        <p role="status">
          {sweep.listing ? words.listing : total ? <Yours>{words.progress(sweep.results.size, total)}</Yours> : !sweep.problem && !sweep.listingCapped && words.empty}
          {sweep.capped && <> {words.capped}</>}
          {sweep.listingCapped && <> {words.listingCapped}</>}
          {sweep.skipped > 0 && <> <span className="quiet">{words.skipped(sweep.skipped)}</span></>}
        </p>
      )}
      {sweep && total > 0 && <Results sweep={sweep} flow={flow} now={site.now()} />}
      <p className="quiet">{words.privacy}</p>
    </Screen>
  );
}
