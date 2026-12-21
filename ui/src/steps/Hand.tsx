import { CHECKER_URL } from '@bib/contracts';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Target } from '../calls.ts';
import { changedLines, confluenceNotice } from '../diff.ts';
import { callOf, nextCallOf, versionLabels, type Pull, type State, type Work } from '../flow.ts';
import { Act, Screen, Yours, soft } from '../parts.tsx';
import { hasPassed, removalDay } from '../schedule.ts';
import type { PageSite, StepProps } from '../site.ts';
import { CHANGE, FIND, HAND, PROVE, STOP, VERDICT, clock, number, stopsOn } from '../words.ts';
import { Cleanup, Remove } from './Cleanup.tsx';
import { Item } from './Form.tsx';
import { Square } from './Receipt.tsx';

/** A Jira key such as `DEMO-12`. Only such a key becomes a link to the work item. */
const KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

/**
 * The work item before it is made. With a form it is drawn as the document that goes to Jira: every part in its own
 * order, and nothing left out. Without one it is the preview, word for word. A warning about the count stands first.
 */
function Preview({ work, open }: { work: Extract<Work, { at: 'proposed' }>; open: (url: string) => void }) {
  // The warning is the form's own when there is a form. Without one it is the lines that the backend puts first.
  const warnings = work.form === null ? partsOf(work.preview).warnings : work.form.warning === null ? [] : [work.form.warning];
  return (
    <div className="frame preview" data-by={work.by} data-form={work.form !== null}>
      {work.by === 'agent' ? <p className="by">{HAND.agent}</p> : null}
      {warnings.map((line) => (
        <p className="warn" key={line}>
          <Yours>{line}</Yours>
        </p>
      ))}
      {work.form === null ? <Draft preview={work.preview} /> : <Item form={work.form} open={open} />}
    </div>
  );
}

/** The warnings that the backend puts first, and the text of the work item itself, which starts at the line that names the space. */
function partsOf(preview: string): { warnings: string[]; rest: string[]; named: boolean } {
  const lines = preview.split('\n');
  const space = lines.findIndex((line) => line.startsWith('Space '));
  const warnings = space > 0 ? lines.slice(0, space) : [];
  return { warnings, rest: lines.slice(warnings.length), named: space >= 0 };
}

/** The text of the work item, word for word and in its own order. */
function Draft({ preview }: { preview: string }) {
  const { rest, named } = partsOf(preview);
  return (
    <p className="draft">
      <Yours>
        {named ? <strong>{rest[0]}</strong> : rest[0]}
        {rest.length > 1 ? `\n${rest.slice(1).join('\n')}` : null}
      </Yours>
    </p>
  );
}

/**
 * The end of the story for a work item: its key, large, as the link to it. Beside it what Jira confirmed, word for
 * word, and what happens next. The approved text stays in Details. Only "Saved as approved." is a plain success.
 */
function Made({ work, open }: { work: Extract<Work, { at: 'made' }>; open: (url: string) => void }) {
  const tone = work.say === 'Saved as approved.' ? 'ok' : 'look';
  return (
    <div className="made">
      {KEY.test(work.key) ? (
        <button type="button" className="link made-key" onClick={() => open(`/browse/${work.key}`)}>
          <Yours>{work.key}</Yours>
        </button>
      ) : (
        <p className="made-key">
          <Yours>{work.key}</Yours>
        </p>
      )}
      <div className="made-says">
        <p className="outcome lead" data-tone={tone}>
          <Yours>{work.say}</Yours>
        </p>
        {/* Without our own note of the item, a check can't close it, so then this line would not be true. */}
        {work.say.startsWith('Saved') ? <p className="lead">{HAND.next}</p> : null}
      </div>
    </div>
  );
}

/** How long the search for a space waits after the last key. */
const SEARCH_WAIT_MS = 250;

/** No more lines of the patch than this are drawn. The picture shows how the file starts, not all of it. */
const PATCH_LINES = 14;

/* Keep the action name short. Its explanation is also read with the button. */
function Way({ name, main = false, off = false, onPress, children }: { name: string; main?: boolean; off?: boolean; onPress: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <button type="button" className="pick" aria-label={name} aria-describedby={id} onClick={onPress} disabled={off}>
      <span className="pick-art" id={id}>{children}</span>
      <span className={main && !off ? 'act act-main' : 'act'} aria-hidden="true">
        {name}
      </span>
    </button>
  );
}

/**
 * The work item as it will be: the call it is about, where that call stands, the answers of the check, the day the
 * call stops and the square of the receipt. Only what the page holds is drawn. A check with no number has none here.
 */
function ItemArt({ state, site }: { state: State; site: PageSite }) {
  const call = callOf(state);
  const proof = state.proof;
  const stops = call ? removalDay(site.entries, call) : null;
  const labels = versionLabels(state);
  const answers: [string, number | null][] = proof
    ? [[labels.old, proof.reads.old?.shown ?? null], [labels.fixed, proof.reads.new?.shown ?? null], [PROVE.ours, proof.countDone ? proof.counted : null]]
    : [];
  const shown = answers.filter((answer): answer is [string, number] => answer[1] !== null);
  return (
    <span className="art art-item">
      <span className="art-head">
        <span className="art-title">
          {proof?.verdict ? <strong>{VERDICT[proof.verdict.result].toUpperCase()}</strong> : null}
          {call ? (
            <>
              <strong>
                <Yours>{soft(`${call.call.method} ${call.call.path}`)}</Yours>
              </strong>
              <Yours>
                {call.file}:{call.line}
              </Yours>
            </>
          ) : null}
        </span>
        {proof?.receipt ? (
          <span className="art-receipt">
            <Square text={`${CHECKER_URL}${proof.receipt}`} />
            {CHANGE.receiptLabel}
          </span>
        ) : null}
      </span>
      {shown.length > 0 ? (
        <span className="art-answers">
          {shown.map(([name, value]) => (
            <span key={name}>
              <b>
                <Yours>{number(value)}</Yours>
              </b>
              {name}
            </span>
          ))}
        </span>
      ) : null}
      {/* Once this site has switched a call off, no screen promises a day any more. */}
      {stops === null || (state.gone && !hasPassed(stops, site.now())) ? null : <span className="art-day">{stopsOn(stops, hasPassed(stops, site.now()))}</span>}
    </span>
  );
}

/** The patch file as it starts: its name and its first lines, each drawn as what it is, a line that goes or one that comes. */
function PatchArt({ diff }: { diff: string }) {
  const lines = diff.split('\n').slice(0, PATCH_LINES);
  return (
    <span className="art art-patch">
      <Yours>before-it-breaks.patch</Yours>
      <code>
        {lines.map((line, n) => (
          <span key={n} data-sign={/^[+-](?![+-]{2} )/.test(line) ? line[0] : undefined}>
            {line}
            {'\n'}
          </span>
        ))}
      </code>
    </span>
  );
}

/** How many lines a patch adds and takes away. */
function linesOf(diff: string): { plus: number; minus: number } {
  const changes = changedLines(diff);
  return { plus: changes.reduce((sum, { came }) => sum + came.length, 0), minus: changes.reduce((sum, { gone }) => sum + gone.length, 0) };
}

/** A branch and where it goes: the base, an arrow into it, and the new branch. */
function Branch({ base, branch }: { base: string | null; branch: string }) {
  return (
    <span className="art-branch">
      {base === null ? null : (
        <>
          <Yours>{base}</Yours>
          <i className="into" />
        </>
      )}
      <Yours>{soft(branch)}</Yours>
    </span>
  );
}

/** The lines a patch adds and takes away, as the two numbers a pull request shows. */
function Lines({ diff }: { diff: string }) {
  const { plus, minus } = linesOf(diff);
  return (
    <span className="art-lines">
      <b>
        <Yours>+{plus}</Yours>
      </b>
      <b data-sign="-">
        <Yours>-{minus}</Yours>
      </b>
    </span>
  );
}

/** The pull request as it would be: the repository, the base with the new branch that goes into it, and the lines. */
function PullArt({ pull, diff }: { pull: Extract<Pull, { at: 'offered' | 'review' }>; diff: string | null }) {
  return (
    <span className="art art-pull">
      <strong>
        <Yours>{soft(pull.repo)}</Yours>
      </strong>
      <Branch base={pull.base} branch={pull.branch} />
      {diff === null ? null : <Lines diff={diff} />}
    </span>
  );
}

/** A pull request that is there already: its number, whether it is open, and its branch. */
function OpenArt({ pull, diff }: { pull: Extract<Pull, { at: 'open' }>; diff: string | null }) {
  return (
    <span className="art art-pull">
      <span className="art-number">
        <b>
          <Yours>#{pull.number}</Yours>
        </b>
        <Yours>{pull.state}</Yours>
      </span>
      <Branch base={pull.where?.base ?? null} branch={pull.branch} />
      {diff === null ? null : <Lines diff={diff} />}
    </span>
  );
}

/**
 * The end of the story for a pull request: its number, large, as the link to it. Beside it what happens next: a
 * person reviews it, and we never merge. Under it where it is and what it holds.
 */
function Opened({ pull, diff, open }: { pull: Extract<Pull, { at: 'open' }>; diff: string | null; open: (url: string) => void }) {
  return (
    <div className="made">
      <button type="button" className="link made-key" onClick={() => open(pull.url)}>
        <Yours>#{pull.number}</Yours>
      </button>
      <div className="made-says">
        <p className="lead">{HAND.pullNext}</p>
      </div>
      <div className="frame preview made-holds">
        <span className="art art-pull">
          {pull.where === null ? null : (
            <strong>
              <Yours>{soft(pull.where.repo)}</Yours>
            </strong>
          )}
          <Branch base={pull.where?.base ?? null} branch={pull.branch} />
          {diff === null ? null : <Lines diff={diff} />}
        </span>
      </div>
    </div>
  );
}

/**
 * The spaces to pick from, behind one press. A search field first, because a site can have many. What is typed goes
 * to Jira's own search a moment after the last key, so a fast typist asks once.
 */
function Spaces({ targets, chosen, off, onSearch, onPick }: { targets: Target[] | null; chosen: string | null; off: string[]; onSearch: (text: string) => void; onPick: (id: string, close: boolean) => void }) {
  const [text, setText] = useState('');
  // What the list on the screen was searched with. It lags behind the field by the wait and by the answer.
  const [asked, setAsked] = useState('');
  const typed = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  useEffect(() => {
    if (!typed.current) return undefined;
    const wait = setTimeout(() => {
      setAsked(text.trim());
      onSearch(text);
    }, SEARCH_WAIT_MS);
    return () => clearTimeout(wait);
    // Only what is typed starts a search. A new `onSearch` with the same text does not.
  }, [text]);
  return (
    <fieldset className="frame calls spaces">
      <legend className="sr">{HAND.space}</legend>
      <input
        ref={field}
        type="search"
        className="find-space"
        value={text}
        aria-label={HAND.search}
        placeholder={HAND.search}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          typed.current = true;
          setText(event.currentTarget.value);
        }}
      />
      {(targets ?? []).map(({ id, name, key }) => (
        <label key={id} className="call">
          {/* A press with the pointer picks and closes the list. The arrow keys only move the choice, so a keyboard can walk it. */}
          {/* A space that took no work item of ours stays in the list, so the person sees it, and can't be picked again. */}
          <input type="radio" name="target" checked={id === chosen} disabled={off.includes(id)} onChange={() => onPick(id, false)} onClick={(event) => event.detail > 0 && onPick(id, true)} />
          <strong>
            <Yours>{name}</Yours>
          </strong>
          <Yours>{key}</Yours>
        </label>
      ))}
      {targets !== null && targets.length === 0 ? <p className="quiet">{asked === '' ? HAND.noSpaces : HAND.noMatch}</p> : null}
    </fieldset>
  );
}

/**
 * The backend's exact answer when this call already had an item in the space (deliver/work-item.ts). Then nothing was
 * written: Jira kept that item's own text, and the text approved here is not what the item holds.
 */
const keptBefore = (work: Work | null): boolean => work?.at === 'made' && work.say === `${work.key} already covers this call.`;

/* The pictures explain the choices in detail. After approval only the approved item belongs here. */
export function HandDetails({ state, site }: Pick<StepProps, 'state' | 'site'>) {
  const { work, pull } = state;
  const diff = state.repair?.kind === 'patched' ? state.repair.diff : null;
  if (work?.at === 'made') {
    if (keptBefore(work)) return null;
    return (
      <div className="frame preview made-holds" data-form={work.form !== null}>
        {work.form === null ? <Draft preview={work.preview} /> : <Item form={work.form} open={site.open} />}
      </div>
    );
  }
  return (
    <div className="previews">
      <div className="frame"><ItemArt state={state} site={site} /></div>
      {diff !== null ? <div className="frame"><PatchArt diff={diff} /></div> : null}
      {pull?.at === 'offered' ? <div className="frame"><PullArt pull={pull} diff={diff} /></div> : null}
      {pull?.at === 'open' ? <div className="frame"><OpenArt pull={pull} diff={diff} /></div> : null}
    </div>
  );
}

/** Where the result goes next: a Jira work item that a person approves, and the patch file. */
export function Hand({ state, flow, site }: StepProps) {
  const { work, targets, pending, space, pull } = state;
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  const notice = repair && confluenceNotice(repair);
  // Show the picker if the page has no opening space or that space refused.
  const elsewhere = site.project === null || state.misfits.includes(site.project.id);
  const hasSpace = !elsewhere || space !== null;
  // The text of a pull request is open, or one was just opened here. Then that is the whole screen.
  const reviewing = pull?.at === 'review';
  const opened = pull?.at === 'open' && pull.fresh;
  const choosing = !reviewing && !opened && (work === null || work.at === 'rejected' || work.at === 'refused');
  const made = work?.at === 'made' && !reviewing && !opened;
  const more = (choosing || made || opened) && nextCallOf(state);
  const diff = repair?.diff ?? null;
  const save = (): void => {
    if (repair === null) return;
    site.download('before-it-breaks.patch', repair.diff);
    flow.patchWasSaved();
  };
  return (
    <Screen
      place={`hand:${reviewing ? 'pull' : opened ? 'opened' : (work?.at ?? 'start')}`}
      status={<Yours>{state.appName}</Yours>}
      details={choosing || (made && !keptBefore(work)) ? <HandDetails state={state} site={site} /> : null}
      ask={opened ? HAND.pulled : made ? (keptBefore(work) ? HAND.kept : HAND.made) : HAND.ask}
      actions={
        <>
          {reviewing ? (
            <>
              <Act main onPress={() => void flow.openPull()} disabled={state.busy !== null}>
                {HAND.approve}
              </Act>
              <Act onPress={flow.leavePull} disabled={state.busy !== null}>
                {HAND.reject}
              </Act>
            </>
          ) : null}
          {work?.at === 'proposed' && !reviewing && !opened ? (
            <>
              <Act main onPress={() => void flow.approveWork()} disabled={state.busy !== null}>
                {HAND.approve}
              </Act>
              <Act onPress={() => void flow.rejectWork()} disabled={state.busy !== null}>
                {HAND.reject}
              </Act>
            </>
          ) : null}
          {more ? (
            <Act main={made || opened} onPress={() => void flow.nextCall()} disabled={state.busy !== null}>
              {FIND.next}
            </Act>
          ) : null}
          {made || opened ? (
            <Act main={!more} onPress={flow.startAgain}>
              {HAND.again}
            </Act>
          ) : null}
          {repair && !choosing ? <Act onPress={save}>{HAND.patch}</Act> : null}
          <Remove state={state} flow={flow} />
        </>
      }
    >
      {choosing && notice ? <p>{notice}</p> : null}
      {choosing ? (
        <div className="picks">
          <Way name={HAND.work} main off={!hasSpace || work?.at === 'refused' || state.busy !== null} onPress={() => void flow.proposeWork()}>
            {HAND.track}
          </Way>
          {repair ? (
            <Way name={HAND.patch} onPress={save}>
              {HAND.save}
            </Way>
          ) : null}
          {/* The third way is drawn only once our backend has answered that it can open one. Its place waits for it. */}
          {pull?.at === 'asking' ? <span className="frame pick-wait" aria-hidden="true" /> : null}
          {pull?.at === 'offered' ? (
            <Way name={HAND.pull} off={state.busy !== null} onPress={() => void flow.reviewPull()}>
              {HAND.propose} <Yours>{pull.repo}</Yours>.
            </Way>
          ) : null}
          {/* One that is open already is no fault. It is shown as it is, and a press goes to it. */}
          {pull?.at === 'open' ? (
            <Way name={HAND.seePull} onPress={() => site.open(pull.url)}>
              {HAND.see} <Yours>#{pull.number}</Yours> (<Yours>{pull.state}</Yours>).
            </Way>
          ) : null}
          {pull?.at === 'no' ? (
            <p className="frame pick-no">
              <Yours>{pull.why}</Yours>
            </p>
          ) : null}
        </div>
      ) : null}
      {reviewing ? (
        <>
          <div className="frame preview pull-text">
            <PullArt pull={pull} diff={diff} />
            <p className="draft">
              <Yours>{pull.preview}</Yours>
            </p>
          </div>
          <p className="quiet">
            <Yours>{pull.say}</Yours>
          </p>
        </>
      ) : null}
      {opened ? <Opened pull={pull} diff={diff} open={site.open} /> : null}
      {choosing && state.patchSaved ? <p className="quiet">{CHANGE.saved}</p> : null}
      {work?.at === 'rejected' ? <p className="lead">{HAND.rejected}</p> : null}
      {work?.at === 'refused' ? (
        <p className="lead">
          <Yours>{work.why}</Yours>
        </p>
      ) : null}
      {/* One quiet line names the space. The list opens only when the person asks for another one. */}
      {choosing && elsewhere && space !== null && !state.picking ? (
        <p className="quiet goes">
          {HAND.in}{' '}
          <strong>
            <Yours>{space.name}</Yours>
          </strong>
          .{' '}
          <button type="button" className="link" onClick={flow.changeSpace}>
            {HAND.change}
          </button>
        </p>
      ) : null}
      {choosing && elsewhere && state.picking ? <Spaces targets={targets} chosen={space?.id ?? null} off={state.misfits} onSearch={(text) => void flow.findTargets(text)} onPick={flow.chooseTarget} /> : null}
      {choosing && elsewhere && space === null && !state.picking && state.spaceAsked ? <p>{targets === null ? HAND.noSpace : HAND.noSpaces}</p> : null}
      {/* What the person's agent found. Each one is a proposal that waits, and is drawn as one. */}
      {choosing && hasSpace && pending.length > 0 ? (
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
      {work?.at === 'proposed' && !reviewing && !opened ? <Preview work={work} open={site.open} /> : null}
      {made ? <Made work={work} open={site.open} /> : null}
      <Cleanup state={state} />
      {state.busy?.slow ? <p className="quiet">{STOP.slow}</p> : null}
    </Screen>
  );
}
