import type { Work } from '../flow.ts';
import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { HAND, PRACTICE, STOP, clock } from '../words.ts';

/** A Jira key such as `DEMO-12`. Only such a key becomes a link to the work item. */
const KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

/**
 * The preview, word for word and in its own order. Only the look tells its parts apart: the warning about the count
 * that the backend puts first, the line that names the space, and the text of the work item.
 */
function Preview({ work }: { work: Extract<Work, { at: 'proposed' }> }) {
  const lines = work.preview.split('\n');
  const space = lines.findIndex((line) => line.startsWith('Space '));
  const warnings = space > 0 ? lines.slice(0, space) : [];
  const rest = lines.slice(warnings.length);
  return (
    <div className="frame preview" data-by={work.by}>
      {work.by === 'agent' ? <p className="by">{HAND.agent}</p> : null}
      {warnings.map((line) => (
        <p className="warn" key={line}>
          <Yours>{line}</Yours>
        </p>
      ))}
      <p className="draft">
        <Yours>
          {space >= 0 ? <strong>{rest[0]}</strong> : rest[0]}
          {rest.length > 1 ? `\n${rest.slice(1).join('\n')}` : null}
        </Yours>
      </p>
    </div>
  );
}

/** Where the result goes next: a Jira work item that a person approves, and the patch file. */
export function Hand({ state, flow, site }: StepProps) {
  const { work, practice, targets, pending } = state;
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  const done = work?.at === 'made' || work?.at === 'rejected' || work?.at === 'refused';
  // The space the page was opened from, or one the person picks from the spaces that can take a work item.
  const hasSpace = site.project !== null || (targets !== null && targets.length > 0);
  let main;
  if (work?.at === 'proposed') {
    main = (
      <>
        <Act main onPress={() => void flow.approveWork()} disabled={state.busy !== null}>
          {HAND.approve}
        </Act>
        <Act onPress={() => void flow.rejectWork()} disabled={state.busy !== null}>
          {HAND.reject}
        </Act>
      </>
    );
  } else if (done || !hasSpace) {
    main = (
      <Act main onPress={flow.startAgain}>
        {HAND.again}
      </Act>
    );
  } else {
    main = (
      <Act main onPress={() => void flow.proposeWork()} disabled={state.busy !== null}>
        {HAND.work}
      </Act>
    );
  }
  // "Saved as approved." is the one line that is a plain success. Anything else is shown as a thing to look at.
  const tone = work?.at === 'made' ? (work.say === 'Saved as approved.' ? 'ok' : 'look') : null;
  return (
    <Screen
      place={`hand:${work?.at ?? 'start'}`}
      status={<Yours>{state.appName}</Yours>}
      ask={HAND.ask}
      actions={
        <>
          {main}
          {repair ? <Act onPress={() => site.download('before-it-breaks.patch', repair.diff)}>{HAND.patch}</Act> : null}
          {practice && !practice.removed ? (
            <Act onPress={() => void flow.removePractice()} disabled={state.busy !== null}>
              {PRACTICE.remove}
            </Act>
          ) : null}
        </>
      }
    >
      {work === null && site.project === null && targets !== null && targets.length > 0 ? (
        <fieldset className="frame calls">
          <legend className="sr">{HAND.space}</legend>
          {targets.map(({ id, name, key }) => (
            <label key={id} className="call">
              <input type="radio" name="target" checked={id === state.target} onChange={() => flow.chooseTarget(id)} />
              <strong>
                <Yours>{name}</Yours>
              </strong>
              <Yours>{key}</Yours>
            </label>
          ))}
        </fieldset>
      ) : null}
      {work === null && site.project === null && targets === null ? <p>{HAND.noSpace}</p> : null}
      {work === null && site.project === null && targets !== null && targets.length === 0 ? <p>{HAND.noSpaces}</p> : null}
      {/* What the person's agent found. Each one is a proposal that waits, and is drawn as one. */}
      {work === null && hasSpace && pending.length > 0 ? (
        <div className="frame preview waits" data-by="agent">
          <p className="by">{HAND.agent}</p>
          <ul className="calls">
            {pending.map((one) => (
              <li key={`${one.requestId}:${one.index}`} className="call">
                <strong>
                  <Yours>
                    {one.file}:{one.line}
                  </Yours>
                </strong>
                <code>
                  {one.method} {one.path}
                </code>
                <Yours>{clock(new Date(one.until).toISOString())}</Yours>
                <Act onPress={() => void flow.reviewWork(one)} disabled={state.busy !== null}>
                  {HAND.review}
                </Act>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {work?.at === 'proposed' ? <Preview work={work} /> : null}
      {work?.at === 'made' ? (
        <p className="frame outcome lead" data-tone={tone}>
          {HAND.made[0]}{' '}
          {KEY.test(work.key) ? (
            <button type="button" className="link" onClick={() => site.open(`/browse/${work.key}`)}>
              <Yours>{work.key}</Yours>
            </button>
          ) : (
            <Yours>{work.key}</Yours>
          )}
          . <Yours>{work.say}</Yours>
          {/* Without our own note of the item, a check can't close it, so then this line would not be true. */}
          {work.say.startsWith('Saved') ? ` ${HAND.made[1]}` : null}
        </p>
      ) : null}
      {work?.at === 'rejected' ? <p className="lead">{HAND.rejected}</p> : null}
      {work?.at === 'refused' ? (
        <p className="lead">
          <Yours>{work.why}</Yours>
        </p>
      ) : null}
      {practice?.removed ? <p className="quiet">{PRACTICE.removed(practice.removed.removed, practice.removed.left)}</p> : null}
      {/* Every practice item that we left where it is, each with the reason, word for word. */}
      {practice?.kept && practice.kept.length > 0 ? (
        <ul className="frame calls kept">
          {practice.kept.map(({ key, why }) => (
            <li key={key} className="call">
              <strong>
                <Yours>{key}</Yours>
              </strong>
              <Yours>{why}</Yours>
            </li>
          ))}
        </ul>
      ) : null}
      {state.busy?.slow ? <p className="quiet">{STOP.slow}</p> : null}
    </Screen>
  );
}
