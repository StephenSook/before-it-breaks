import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { StepResult, Which } from '@bib/contracts';
import { filesBehind } from '../../../packages/engine/src/files.ts';
import { DotField, type Picks } from '../DotField.tsx';
import { isAbsent, plainOf } from '../difference.ts';
import { callOf, canPractice, countsTotal, faultsOf, guessWas, headline, nextCallOf, picksItem, playsWhole, readsOf, reasonOf, testOf, testsOf, versionLabels, versionOf, type Proof, type Test } from '../flow.ts';
import { Act, Fact, Mark, Screen, Seconds, Yours } from '../parts.tsx';
import { atReplacement, daysLeft, entryOf, hasPassed } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { Cleanup, Remove } from './Cleanup.tsx';
import { CallsOnly } from './CallsOnly.tsx';
import { Early } from './Early.tsx';
import { Sent } from './Sent.tsx';
import { AGENT, MOVED, SENT } from '../words.ts';
import { ASKED, CHANGE, DETAILS, DIFFERENT, FIND, GUESS, NEXT, OLD_SILENT, PICK, PLANT, PLAY, PROVE, STOP, TEST, VERDICT, afterSwitchOff, aroundKey, before, callOnly, clock, day, estimate, number, runDetails, stopsOn, tested, why } from '../words.ts';

/** The board before its check has started: every frame waits. Only the sample app shows it, on its way to the check. */
const NOT_STARTED: Proof = {
  proofId: '', origin: 'live', planted: null, scope: 'code', before: null, pointsEstimate: 0, attempt: 0, reads: {}, sunset: null, controls: [], asking: null, since: 0,
  slow: false, counted: null, countDone: false, verdict: null, swap: null, receipt: null, missing: [], notFinished: false, hidden: null, testSays: null, guess: null,
};

/** What one frame of the board has to show. Worked out in one place, so the frame, its colour and the line that joins always agree. */
interface Seen {
  /** `waiting` has not been asked yet, `asking` is being read now, `back` has its answer or its failure. */
  state: 'waiting' | 'asking' | 'back';
  /** The number or the word under the frame. */
  value: ReactNode;
  /** How many squares are lit, or null when there is no picture to draw. */
  lit: number | null;
  /** True for an answer that is not the right one: a lost total, another answer, or the answer in a test. */
  wrong: boolean;
  /** True when its number is right all the same. Then the number and the squares stay light, and only the frame is red. */
  same: boolean;
  /** True when one item is hidden from this answer, so its place is marked on the board. */
  marked: boolean;
  /** The one item that is out while the number stays whole, counted from 0. Null when none is. */
  out: number | null;
  /** True when this answer came back whole, so it can stand beside the others. */
  right: boolean;
  /** The value takes more room than a short number. */
  long: boolean;
}

function Asking({ proof, now }: { proof: Proof; now: () => number }) {
  return <p className="wait">{PROVE.asking} <Seconds since={proof.since} now={now} /></p>;
}

const dash = <p className="none" aria-hidden="true">-</p>;

/** One of Jira's answers. Before the read comes back it has a dash or the wait, never a number. */
function seenOf(proof: Proof, which: Which, wantsTotal: boolean, test: Test | null, lost: number | null = null, silent = false, picked: number | null = null): Seen {
  const read: StepResult | undefined = proof.reads[which];
  const over = proof.verdict !== null || proof.notFinished;
  const old = read?.run.failures.filter((failure) => failure.role === 'old-call') ?? [];
  // Off: the call answered 410. Or it answered nothing but 404 or 401, and the line of this result says that it no
  // longer answers. Without that line a 404 can be a board that this person can't open, so it is not called off.
  const gone = old.find(({ status }) => status === 410) ?? (silent && which.startsWith('old') && old.length > 0 && old.every(({ status }) => status === 404 || status === 401) ? old[0] : undefined);
  const off = gone !== undefined;
  // In a test the frame shows what the repaired code gave in that test, with the values that came with it.
  const shown = test ? test.shown : read?.shown;
  const rows = test ? test.rows : read?.run.items;
  const valid = read?.run.state === 'ok' && !off;
  const picture = valid ? shown ?? rows ?? null : null;
  const drawn = picture !== null && Number.isSafeInteger(picture) && picture >= 0 ? picture : null;
  // The item that a person picked is dark at its own place. When the number went down with it, the board still has
  // a square for every item up to the number before, and the one that is out is among them.
  const lit = drawn !== null && test && picked !== null && !test.sameTotal ? drawn + 1 : drawn;
  const missing = valid && wantsTotal && shown === null;
  // Wrong: the total is gone, this is the answer in a test, or the check found that this version gives another answer.
  const other = (which === 'new' ? proof.verdict : which === 'swap' ? proof.swap : null)?.result === 'DIFFERENT';
  // The number can be right although the answer is not: a row is gone and the total did not move, or the answers
  // differ somewhere else. Then the number stays light, so a person sees that the totals match.
  const today = proof.reads.old;
  const same = test ? test.sameTotal : valid && other && shown != null && today?.run.state === 'ok' && shown === today.shown;
  // `lost` is the row that a repair broken on purpose lost. Its place is marked the same way.
  const out = test && picked !== null ? picked - 1 : test?.sameTotal && test.what === 'item' ? Math.max(0, (test.position ?? 1) - 1) : same ? lost : null;
  const base = { lit, wrong: missing || test !== null || (valid && other), same, marked: test !== null, out, right: valid, long: shown != null && number(shown).length > 5 };
  if (proof.asking === which) return { ...base, state: 'asking', value: dash };
  if (read === undefined) {
    // A read that failed outright, or one the proof never reached. A dash while there is still hope.
    const failed = proof.missing.includes(which) || over;
    return { ...base, state: failed ? 'back' : 'waiting', value: failed ? <p className="word">{PROVE.failed}</p> : dash };
  }
  let value;
  if (off) {
    value = (
      <>
        <p className="word">{PROVE.off}</p>
        <p className="sub">
          <Yours>{gone.status}</Yours>
        </p>
      </>
    );
  } else if (read.run.state !== 'ok') {
    value = <p className="word">{PROVE.failed}</p>;
  } else if (shown != null) {
    value = <p className="num">{number(shown)}</p>;
  } else {
    // No number to show. When a total was meant to be there, say that it is gone.
    // The row count is small on purpose, so it can never be read as a total.
    value = (
      <>
        <p className="word">{wantsTotal ? PROVE.noTotal : PROVE.noNumber}</p>
        <p className="sub">
          <Yours>{PROVE.rows(rows ?? read.run.items)}</Yours>
        </p>
      </>
    );
  }
  return { ...base, state: 'back', value };
}

/** Our own count. One square is lit for each item we read, and the number rises with it. */
function countOf(proof: Proof): Seen {
  const counted = proof.counted;
  return {
    state: counted !== null ? 'back' : proof.asking === 'walk' ? 'asking' : 'waiting',
    value: counted === null ? dash : <p className="num">{number(counted)}</p>,
    lit: counted,
    wrong: false,
    same: false,
    marked: false,
    out: null,
    right: counted !== null && proof.countDone,
    long: counted !== null && number(counted).length > 5,
  };
}

interface FrameProps {
  name: Which | 'walk';
  label: string;
  seen: Seen;
  /** How many items the board holds. The same in every frame, so the pictures can be compared. */
  total: number;
  /** True when this answer is one of those that agree. */
  joined: boolean;
  proof: Proof;
  now: () => number;
  onScale: (each: number) => void;
  /** One quiet line under this frame. It takes no room, so nothing moves when it comes. */
  note?: string | null;
  /** True while the one press shows this answer. The others then stand back. */
  lit?: boolean;
  /** When given, a person can pick the item to hide on this board. Only the repaired answer ever has it. */
  picks?: Picks | undefined;
  /** One more quiet line that is not text of the person, in the same room under the frame. */
  under?: ReactNode;
}

/** One frame of the board: its name, its picture and its number. It keeps its size and its place in every state. */
function Frame({ name, label, seen, total, joined, proof, now, onScale, note = null, lit = false, picks, under = null }: FrameProps) {
  const missing = name !== 'walk' && proof.reads[name]?.shown === null && seen.state === 'back' && seen.lit !== null && !seen.marked
    ? total - seen.lit : 0;
  const test = name === 'new' ? testOf(proof) : null;
  const picked = test?.caught && test.what === 'item' && seen.out !== null
    ? test.key ?? (test.position ? PROVE.place(test.position) : null) : null;
  return (
    <figure className="answer-box" data-which={name} data-state={seen.state} data-wrong={seen.wrong} data-same={seen.same} data-joined={joined} data-long={seen.long} data-now={lit || undefined}>
      <figcaption>{label}</figcaption>
      <div className="frame plot">
        {name === 'new' || name === 'swap' ? <i className="read-page" aria-hidden="true" /> : null}
        {seen.state === 'asking' ? <Asking proof={proof} now={now} /> : null}
        {seen.state !== 'asking' && seen.lit !== null ? (
          <DotField total={Math.max(total, seen.lit)} lit={seen.lit} read={proof.reads.new?.run.items ?? proof.reads.swap?.run.items ?? 0}
            outline={missing > 0} marked={seen.marked} out={seen.out} onScale={onScale} fill={name === 'walk'} picks={picks} />
        ) : null}
        {picked ? (
          <span className="loupe" aria-hidden="true">
            <canvas />
            <Yours>{picked}</Yours>
          </span>
        ) : null}
      </div>
      <div className="value">
        {name === 'swap' && proof.verdict && missing > 0 && seen.lit !== null ? (
          <>
            <p className="word">{PROVE.noTotal}</p>
            <p className="missing"><Yours>{PROVE.shortPage(seen.lit, total)}</Yours></p>
          </>
        ) : (
          <>
            {seen.value}
            {missing > 0 ? <p className="missing"><Yours>{PROVE.outOfSight(missing)}</Yours></p> : null}
          </>
        )}
      </div>
      {note === null ? null : (
        <p className="sent">
          <Yours>{note}</Yours>
        </p>
      )}
      {under}
    </figure>
  );
}

function ProofId({ id }: { id: string }) {
  const text = useRef<HTMLElement>(null);
  const [note, setNote] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setNote(DETAILS.copied);
    } catch {
      // The Jira frame can block clipboard access. Leave the full id selected for a manual copy.
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setNote(DETAILS.copyByHand);
    }
  };
  return (
    <Fact name={DETAILS.proofId}>
      <div className="proof-id">
        <code ref={text}>{id}</code>
        <Act onPress={() => void copy()}>{DETAILS.copy}</Act>
        <span role="status">{note}</span>
      </div>
    </Fact>
  );
}

function unreadLocations(state: StepProps['state']): string[] {
  const call = callOf(state);
  const report = state.scan?.report;
  if (!call || !report) return [];
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  // A11 preserves the old answer, so the proof ignores unread fields of that answer.
  const own = repair?.recipe === 'A11' ? [] : call.unread.filter((value) => /^.+:[1-9]\d*$/.test(value));
  if (own.length) return [...new Set(own)];
  const entry = report.entries[call.id];
  if (!entry) return [];
  const skipped = report.skipped.map(({ path }) => path);
  const behind = filesBehind(entry, repair?.files ?? [], skipped);
  const unreadable = state.proof?.watched ? [] : report.unreadable;
  const fallback = [
    ...unreadable.filter(({ file }) => behind.has(file)).map(({ file, line }) => `${file}:${line}`),
    ...skipped.filter((path) => behind.has(path)),
  ];
  return [...new Set(fallback)];
}

/** The proof: three answers, our own count, then the verdict. Everything on it comes from a read that really ran. */
export function Prove({ state, flow, site }: StepProps) {
  // How many items one square stands for. The board says so itself once it is drawn. Until then nothing is said.
  const [each, setEach] = useState(0);
  // What the board of the repaired answer says and does when a person can pick the item to hide on it.
  const picks = useMemo((): Picks => ({ onPick: (item) => void flow.hideOne(item), label: PROVE.pickLabel, place: PROVE.place, hint: PROVE.pick }), [flow]);
  const proof = state.proof ?? (state.auto ? NOT_STARTED : null);
  if (proof === null) return null;
  // The sample app is on its way to its check: the scan, the repair and the board are found while the board waits.
  const getting = state.proof === null;
  const call = callOf(state);
  if (call?.alreadyMoved) {
    const result = proof.moved;
    const failed = proof.notFinished || result?.result === 'NOT PROVEN';
    const numbers = result && result.result !== 'NOT PROVEN' ? result : null;
    return (
      <Screen
        place={result ? 'prove:count' : 'prove:counting'}
        status={<Yours>{state.appName}</Yours>}
        ask={numbers ? MOVED.says(numbers.app, numbers.counted) : failed ? VERDICT['NOT PROVEN'].toUpperCase() : MOVED.waiting}
        details={result && proof.proofId ? <dl><ProofId id={proof.proofId} /></dl> : null}
        actions={result || failed ? <>
          <Act main onPress={() => flow.go('change')}>{NEXT.change}</Act>
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </> : <Act onPress={flow.stopCheck}>{PROVE.stop}</Act>}
      >
        {numbers ? <div className="frame">
          <p>{MOVED[numbers.result]}</p>
          <p className="num">{MOVED.repaired(numbers.repaired)}</p>
          <p>{ASKED.you}. {CHANGE.approximate}</p>
        </div> : null}
        {failed ? <p>{result?.result === 'NOT PROVEN' ? result.why : STOP.noReply}</p> : null}
      </Screen>
    );
  }
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  const version = versionOf(state);
  const holdsTotal = version && 'holdsTotal' in version ? version.holdsTotal : repair?.holdsTotal;
  const hand = proof.receipt ? CHANGE.receipt : CHANGE.hand;
  const reads = readsOf(proof);
  const reason = reasonOf(proof);
  const verdict = proof.verdict;
  const hidden = proof.hidden !== null && proof.hidden !== 'asking' ? proof.hidden : null;
  const test = testOf(proof);
  // The tests this check holds, in the order a person sees them. The first one names the button.
  const fresh = proof.reads.new;
  const tests = hidden ? hidden.tests : fresh ? testsOf(fresh, proof.controls) : [];
  const coming = tests[hidden ? hidden.at + 1 : 0];
  const line = reason ? why(reason, reads, proof.scope === 'code' ? repair?.needs : undefined) : null;

  const plain = verdict?.firstDifference ? plainOf(verdict.firstDifference) : null;
  // A repair that we broke by losing one row: the difference names the row, so its place on the board is known.
  const lost = proof.planted === 'lost-row' && plain?.item != null ? plain.item - 1 : null;
  const item = !plain || plain.item === null ? null : plain.item === 1 ? PROVE.firstItem : (
    <>
      {PROVE.item} <Yours>{number(plain.item)}</Yours>
    </>
  );
  const first = proof.reads.old ?? proof.reads.new;
  const entry = call ? entryOf(site.entries, call) : undefined;
  const asApp = verdict?.cautions.includes('asked-as-you-not-as-the-app') ?? false;
  const wantsTotal = countsTotal(call);
  const previous = proof.reads.old;
  const baseline = previous?.run.state === 'ok' ? previous.shown : null;
  const short = proof.planted === 'parent-null';
  const total = wantsTotal && baseline !== null && Number.isSafeInteger(baseline) ? Math.max(0, baseline) : 0;

  // Our sample asks for a guess before its second answer is shown. While that question is open the answer stays
  // covered, also when Jira has sent it already. After the pick, the guess stands under the answer it was about.
  const asked = proof.guess?.picked === null && verdict === null && !proof.notFinished;
  const second = seenOf(proof, 'swap', wantsTotal, null);
  const covered: Seen = asked && second.state === 'back' ? { ...second, state: 'waiting', value: dash, lit: null, wrong: false, same: false, right: false, long: false } : second;
  const was = guessWas(proof);
  const guessed = was === null ? null : (
    <p className="sent guess" data-right={was}>
      <span className="sr">{was ? GUESS.right : GUESS.wrong}</span>
      {!was && proof.guess?.picked === 'number' && baseline !== null ? (
        <s>
          <Yours>{number(baseline)}</Yours>
        </s>
      ) : null}
    </p>
  );

  const nextCall = nextCallOf(state);
  const noEpic = call?.call.which === '4';
  const extraAction = nextCall !== undefined || (state.sample && noEpic);
  const removed = state.practice?.removed;
  const countedBefore = !!removed && state.practice?.removedAfter === proof.proofId;
  // Shorter captions leave room for the note about the count and the removal totals.
  const compact = countedBefore && !hidden ? PROVE.afterRemoval : null;
  const labels = versionLabels(state);
  const countLabel = compact?.count ?? (extraAction ? PROVE.ourCount : PROVE.ours);
  const frames: { name: Which | 'walk'; label: string; seen: Seen }[] = [
    { name: 'old', label: compact?.old ?? labels.old, seen: seenOf(proof, 'old', wantsTotal, null, null, line?.say === OLD_SILENT) },
    { name: 'swap', label: compact?.swap ?? (verdict && !version ? PROVE.swapResult : labels.swap), seen: covered },
    { name: 'new', label: short ? PLANT.filter : labels.fixed, seen: seenOf(proof, 'new', wantsTotal, test, lost, false, hidden?.picked ?? null) },
    // Our own count is there whenever the check runs it: for a repair that holds the total, and always when only the
    // calls are compared, because our own function then gives the total back.
    ...((getting && !repair && !version ? !call || wantsTotal : proof.scope === 'call' || holdsTotal) ? [{ name: 'walk' as const, label: countLabel, seen: countOf(proof) }] : []),
  ];
  const sent = proof.sunset === null ? null : PROVE.sent(day(proof.sunset));
  const moved = call && atReplacement(call, entry);
  const stops = moved ? null : entry?.planFor ?? null;
  const now = site.now();
  const passed = hasPassed(stops, now);
  const points = getting ? (state.input?.pointsEstimate ?? 0) : proof.pointsEstimate;
  // A read waits inside its own frame. Every wait that has no frame of its own to wait in is said under the board,
  // in room that is always there, so no frame moves.
  const below = proof.asking !== null && !frames.some(({ name, seen }) => name === proof.asking && seen.state === 'asking');

  // One line joins the answers that agree. It skips an answer that is wrong,
  // and there is no line at all unless the verdict is that they agree.
  const agree = verdict?.result === 'SAME' && !hidden && !line;
  const joined = frames.map(({ seen }) => agree && seen.right && !seen.wrong);
  const from = joined.indexOf(true);
  const upto = joined.lastIndexOf(true);

  let result = null;
  let next = null;
  let locations: string[] = [];
  // While it runs, keep the way out beside the guess.
  const running = verdict === null && !proof.notFinished && points > 0;
  if (running) {
    next = (
      <>
        {/* The two answers to the guess: the number the app gives today, and none. Neither is the main action. */}
        {asked && baseline !== null ? (
          <>
            <Act onPress={() => flow.guess('number')}>
              <Yours>{number(baseline)}</Yours>
            </Act>
            <Act onPress={() => flow.guess('none')}>{PROVE.noTotal}</Act>
          </>
        ) : null}
        <Act onPress={flow.stopCheck}>{PROVE.stop}</Act>
      </>
    );
  }
  if (hidden) {
    const [plain, word] = test ? tested(test, hidden.picked, !!version) : ['', TEST.unavailable];
    // An item that the person picked is named by its key, set apart as their own data, between the same words.
    const around = test ? aroundKey(test, !!version) : null;
    const did = around ? (
      <span className="named">
        {around[0]} <Yours>{test?.key}</Yours>{around[1]}
      </span>
    ) : (
      plain
    );
    result = test?.caught ? (
      <p className="say">
        {did} <strong className="mark caught">{word}</strong>
      </p>
    ) : (
      <p className="say">
        {did} {word}
      </p>
    );
    // One test with each press. The way back is the main action only when no test is left.
    next = (
      <>
        {coming ? (
          <Act main onPress={() => void flow.hideOne()}>
            {coming.what === 'count' ? PROVE.lower : PROVE.hide}
          </Act>
        ) : null}
        <Act main={!coming} onPress={flow.putBack}>
          {PROVE.putBack}
        </Act>
      </>
    );
  } else if (line) {
    // Missing check records share this reason. Only the verdict sentence distinguishes unread code.
    let explanation: ReactNode = line.say;
    if (verdict && reason === 'not-pinned') {
      if (verdict.say.includes('could not read')) locations = unreadLocations(state);
      explanation = locations.length ? (
        <>
          {line.say} {PROVE.review} <Yours>{locations[0]}</Yours>
          {locations.length > 1 ? ' ' + SENT.more(locations.length - 1) : null}.
        </>
      ) : verdict.say;
    } else if (version && verdict && reason === 'read-failed') explanation = verdict.say;
    result = (
      <>
        <Mark kind="dashed">{VERDICT['NOT PROVEN']}</Mark>
        <p className="say">{explanation}</p>
        {reason === 'old-call-gone' && fresh?.shown != null && proof.countDone && proof.counted === fresh.shown &&
        verdict?.control === 'caught' && tests.some(({ what, caught }) => what === 'item' && caught) ? (
          <p className="say">
            <Yours>{afterSwitchOff(fresh.shown, proof.counted, proof.scope)}</Yours>
          </p>
        ) : null}
        {/* What was signed before stays true for its own day. It never stands without that day. */}
        {proof.before ? (
          <p className="earlier">
            <Yours>{before(proof.before)}</Yours>
          </p>
        ) : null}
      </>
    );
    const canDo = line.next !== 'practice' ? line.next : !canPractice(state) ? 'other-app' : site.project ? 'practice' : 'again';
    next = (
      <Act main onPress={() => void flow.next(canDo)}>
        {version && canDo === 'change' ? hand : NEXT[canDo]}
      </Act>
    );
  } else if (verdict?.result === 'DIFFERENT') {
    result = (
      <>
        <Mark kind="hollow">{VERDICT.DIFFERENT}</Mark>
        {/* The advice is for a person's own change. A repair that we broke ourselves has its label above. */}
        {proof.planted === null ? <p className="say">{DIFFERENT}</p> : null}
        {short && fresh?.run.state === 'ok' && fresh.shown !== null ? (
          <div className="frame difference">
            <p className="where">{PLANT.short(fresh.shown)}</p>
          </div>
        ) : plain && verdict.firstDifference ? (
          <div className="frame difference" data-lost={lost !== null}>
            {/* Which item it is, in a person's words. The place as the engine names it is in Details. */}
            <p className="where">
              {item === null ? (
                <>
                  {PROVE.firstDifference}: <Yours>{verdict.firstDifference.path}</Yours>
                </>
              ) : lost === null ? (
                item
              ) : (
                <>
                  {item}: <Yours>{plain.old}</Yours> {PLANT.missing}
                </>
              )}
            </p>
            {/* The row we lost ourselves is said in one line. Both values are in Details, word for word. */}
            {lost === null ? (
              <dl>
                <dt>{PROVE.was}:</dt>
                <dd>{isAbsent(plain.old) ? SENT.missing : <Yours>{plain.old}</Yours>}</dd>
                <dt>{PROVE.is}:</dt>
                <dd>{isAbsent(plain.new) ? SENT.missing : <Yours>{plain.new}</Yours>}</dd>
              </dl>
            ) : null}
          </div>
        ) : null}
      </>
    );
    next = (
      <Act main onPress={() => void flow.next('again')}>
        {NEXT.again}
      </Act>
    );
  } else if (verdict?.result === 'SAME') {
    result = asApp ? (
      <dl className="asked">
        <dt>{ASKED.you}</dt>
        <dd>
          <Mark kind="solid">{VERDICT.SAME}</Mark>
        </dd>
        <dt>{ASKED.app}</dt>
        <dd>
          <Mark kind="dashed">{VERDICT['NOT PROVEN']}</Mark>
        </dd>
      </dl>
    ) : (
      <>
        <Mark kind="solid">{VERDICT.SAME}</Mark>
        {verdict.scope === 'code' ? (
          <p className="meaning">
            {baseline !== null && baseline === fresh?.shown && call
              ? <Yours>{PROVE.match(baseline, call.call.which)}</Yours> : PROVE.agree}
          </p>
        ) : null}
        {/* How early that is, and the day for the calendar. It steps aside while the one press plays. */}
        {state.tour === null ? <Early state={state} site={site} /> : null}
      </>
    );
    next = (
      <>
        <Act main onPress={() => void flow.next('change')}>
          {version ? hand : NEXT.change}
        </Act>
        {/* The receipt is there as soon as the result is signed. It waits for nothing. */}
        {proof.receipt !== null && repair ? (
          <button type="button" className="act act-square" aria-label={CHANGE.receipt} title={CHANGE.receipt} onClick={() => flow.go('receipt')}>
            {CHANGE.receiptLabel}
          </button>
        ) : null}
        {/* The whole proof in one press. The single steps stay beside it, for a person who wants one at a time. */}
        {playsWhole(state) ? (
          <button type="button" className="act act-play" title={PROVE.play} onClick={() => void flow.playAll()} disabled={proof.hidden === 'asking'}>
            <span>{PROVE.play}</span>
          </button>
        ) : null}
        {verdict.control === 'caught' && coming && proof.testSays === null ? (
          <Act onPress={() => void flow.hideOne()} disabled={proof.hidden === 'asking'}>
            {proof.hidden === 'asking' ? PROVE.hiding : coming.what === 'count' ? PROVE.lower : PROVE.hide}
          </Act>
        ) : null}
        {/* The test can't be shown again for this check. The backend's sentence stands where its button was, quietly. */}
        {proof.testSays === null ? null : (
          <p className="cost">
            <Yours>{proof.testSays}</Yours>
          </p>
        )}
      </>
    );
  }

  // After a repair that was broken on purpose there is one way on: the check of the real repair.
  if (proof.planted !== null && (verdict !== null || proof.notFinished) && !hidden) {
    next = (
      <Act main onPress={() => void flow.next('again')}>
        {NEXT.again}
      </Act>
    );
  }
  // While the one press plays, the way out of it is the only button. How far it is stands beside the key, as four squares.
  const tour = state.tour;
  if (tour !== null) next = <Act onPress={flow.stopPlay}>{PROVE.stop}</Act>;
  const beat = tour === null ? 0 : tour.at === 'answers' ? 1 : hidden && hidden.at > 0 ? 3 : 2;
  // The item to hide can be picked on the board of the repaired answer. One plain SAME ANSWER says so in one line.
  // A result with a sentence of its own, or a screen that points to another way on, has its line of guidance already.
  const pickable = picksItem(state);
  const hint = pickable && !hidden && playsWhole(state) && !extraAction && !state.practice;
  const plants = state.sample && verdict !== null && proof.origin === 'live' && proof.scope === 'code' && repair !== null;
  const done = (verdict !== null || proof.notFinished) && proof.hidden === null;
  const question = reason === 'not-pinned' ? PROVE.askStopped
    : compact ? compact[noEpic ? 'noEpic' : wantsTotal ? 'total' : 'plain']
    : noEpic ? FIND.noEpic : wantsTotal ? PROVE.askTotal : PROVE.askPlain;
  const report = state.scan?.report;
  const position = noEpic && report ? FIND.position(report.calls.indexOf(call) + 1, report.calls.length) : null;
  // Practice results need room for cleanup. The definition stays in Details after the check.
  const defineEpic = position && !hidden && !(state.practice && verdict);
  const finding = getting && report && !state.results.size;

  return (
    <Screen
      place="prove"
      turn={proof.attempt}
      status={
        <>
          <Yours>{state.appName}</Yours>
          {call ? (
            <Yours>
              {call.file}:{call.line}
            </Yours>
          ) : null}
          {/* Once this site has switched a call off, no date is promised any more. */}
          {stops !== null && (passed || !state.gone) ? (
            <span className={sent === null ? undefined : 'if-wide'}>
              <Yours>{stopsOn(stops, passed)}</Yours>
            </span>
          ) : null}
          {/* A narrow window has no room under the first frame, so there the day that Jira sent stands here. */}
          {sent === null ? null : (
            <span className="if-narrow">
              <Yours>{sent}</Yours>
            </span>
          )}
          {points > 0 && proof.origin === 'live' && stops && !passed && !state.gone ? (
            <Yours>{PROVE.left(daysLeft(stops, now))}</Yours>
          ) : null}
          {/* The board and the time are in Details too, so a narrow window leaves them there. */}
          {state.input ? (
            <span className="if-wide board-label">
              <Yours>{state.input.label}</Yours>
            </span>
          ) : null}
          {running && proof.origin === 'live' ? <Yours>{estimate(points)}</Yours> : first ? (
            <span className="if-wide">
              <Yours>{PROVE.checked(clock(first.run.startedAt))}</Yours>
            </span>
          ) : null}
        </>
      }
      ask={asked ? GUESS.ask : finding ? headline(report, site.entries, site.now(), state.gone) : getting && !call ? FIND.reading : question}
      aside={
        each > 0 || tour !== null || hint || position ? (
          <>
            {position ? <span className="epic"><Yours>{position}</Yours>{defineEpic ? ' ' + FIND.epic : null}</span> : null}
            {hint ? <span className="hint">{PROVE.pick}</span> : null}
            {tour === null ? null : (
              <span className="beats" aria-hidden="true">
                {[1, 2, 3, 4].map((n) => (
                  <i key={n} data-on={n <= beat || undefined} />
                ))}
              </span>
            )}
            {each > 0 ? (
              <>
                <span className="sr">{PROVE.scale(each)}</span>
                <span className="key" aria-hidden="true">
                  {PROVE.scaleMark(each)}
                </span>
                {call ? <Yours> {PROVE.unit(call.call.which, each)}</Yours> : null}
              </>
            ) : null}
          </>
        ) : (
          ''
        )
      }
      actions={
        <>
          {next}
          {done && tour === null && version && verdict && verdict.result !== 'SAME' && line?.next !== 'change' && line?.next !== 'work' ? (
            <Act onPress={() => void flow.next('change')}>{hand}</Act>
          ) : null}
          {done && tour === null && plants && noEpic && proof.planted === null ? (
            <Act onPress={() => void flow.plant('parent-null')} disabled={state.busy !== null}>{PLANT.testParent}</Act>
          ) : null}
          {done && tour === null && nextCall ? (
            <Act onPress={() => void flow.nextCall()} disabled={state.busy !== null}>{FIND.next}</Act>
          ) : null}
        </>
      }
      // Under the buttons, as plain text: the row of buttons is full, and this one must never fall off the screen.
      // Its row is there for the whole check of a site with practice items, so nothing moves when it comes.
      under={state.practice ? verdict && !hidden && tour === null ? <Remove quiet state={state} flow={flow} /> : <></> : null}
      agent={site.agent && done && verdict && proof.proofId && tour === null
        ? { ready: site.agent, label: AGENT.check, prompt: AGENT.explain(proof.proofId) }
        : undefined}
      details={tour !== null ? undefined : (
        <dl>
          {done && report && report.calls.length > 1 ? <Act onPress={() => flow.go('find')} disabled={state.busy !== null}>{FIND.list}</Act> : null}
          {position && !defineEpic ? <p>{FIND.epic}</p> : null}
          {locations.length > 0 ? (
            <Fact name={PROVE.review}>
              <ul>
                {locations.map((place, i) => <li key={i}><Yours>{place}</Yours></li>)}
              </ul>
            </Fact>
          ) : null}
          {/* Code that our checker can't run: the calls alone can still be compared. Offered here, behind one press. */}
          <CallsOnly state={state} flow={flow} site={site} />
          {plants ? (
            <Fact name={PLANT.ask}>
              <div className="plants">
                {faultsOf(state).map((id) => (
                  <Act key={id} onPress={() => void flow.plant(id)} disabled={state.busy !== null}>
                    {PLANT.go[id]}
                  </Act>
                ))}
              </div>
            </Fact>
          ) : null}
          {verdict?.cautions.includes('count-is-approximate') ? (
            <>
              <p>{DETAILS.approximate}</p>
              <p>{DETAILS.countMatch}</p>
            </>
          ) : null}
          <p>{runDetails(proof.scope, proof.origin, reads.some(({ run }) => run.state === 'ok' && run.requests > 0))}</p>
          {proof.watched ? <p>{DETAILS.watched(proof.watched)}</p> : null}
          {verdict?.control === 'caught' ? <p>{DETAILS.playback}</p> : null}
          {verdict && proof.proofId ? <ProofId id={proof.proofId} /> : null}
          <Fact name={DETAILS.question}>{state.input ? <Yours>{state.input.label}</Yours> : null}</Fact>
          {call ? (
            <Fact name={moved ? DETAILS.newAddress : DETAILS.oldAddress}>
              <code>
                {call.call.method} {call.call.path}
              </code>
            </Fact>
          ) : null}
          {!moved && entry?.replacement ? (
            <Fact name={DETAILS.newAddress}>
              <code>
                {entry.replacement.method} {entry.replacement.path}
              </code>
            </Fact>
          ) : null}
          {verdict?.firstDifference ? (
            <Fact name={PROVE.firstDifference}>
              <code>{verdict.firstDifference.path}</code>{' '}
              <Yours>
                {verdict.firstDifference.old}, {verdict.firstDifference.new}
              </Yours>
            </Fact>
          ) : null}
          <Fact name={DETAILS.reads}>
            <table>
              <tbody>
                {reads.map(({ run, shown }, i) => (
                  <tr key={`${run.which}:${i}`}>
                    <td>
                      <Yours>{run.which}</Yours>
                    </td>
                    <td>
                      <Yours>{clock(run.startedAt)}</Yours>
                    </td>
                    <td>
                      <Yours>
                        {DETAILS.read(run.state, run.requests, run.items, run.ms, shown)}
                      </Yours>
                    </td>
                    <td>
                      <Yours>{run.answerSha256?.slice(0, 12) ?? run.error ?? run.cutWhy ?? ''}</Yours>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Fact>
          <Sent proof={proof} />
          <Fact name={DETAILS.points}>
            <Yours>{number(proof.pointsEstimate)}</Yours>
          </Fact>
          {/* The day after the date, played before it comes. Jira is asked nothing, and every screen then says so. */}
          {!version && verdict !== null && proof.origin === 'live' && proof.planted === null ? <Act onPress={() => void flow.playSwitchOff()}>{PLAY.go}</Act> : null}
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </dl>
      )}
    >
      <div className="verdict" data-joined={from === 0}>
        {getting && call ? <p className="wait">{state.repair === null && !version ? PICK.writing : PICK.looking}</p> : null}
        {getting && state.busy?.slow ? <p className="quiet">{STOP.slow}</p> : null}
        {below ? <Asking proof={proof} now={site.now} /> : null}
        {proof.slow ? <p className="quiet">{PROVE.slow}</p> : null}
        {result}
        {verdict && verdict.scope === 'call' && !hidden ? <p className="say">{callOnly(verdict)}</p> : null}
      </div>
      <div className="answers" key={proof.attempt} data-pull={version ? true : undefined} data-tour={tour?.at === 'answers' ? 'answers' : undefined}>
        {frames.map(({ name, label, seen }, i) => (
          <Frame key={name} name={name} label={label} seen={seen} total={total} joined={joined[i] ?? false} proof={proof} now={site.now} onScale={setEach} note={name === 'old' ? sent : null} lit={tour?.at === 'answers' && tour.frame === name} picks={name === 'new' && pickable ? picks : undefined} under={name === 'swap' ? guessed : null} />
        ))}
      </div>
      <div className="join" aria-hidden="true" data-on={from === 0}>
        {frames.map(({ name }, i) => (
          <i key={name} data-pin={from === 0 && joined[i]} data-rail={from === 0 && i < upto} />
        ))}
      </div>
      {verdict && !hidden && (!removed?.removed || countedBefore) ? <Cleanup state={state} countedBefore={countedBefore} /> : null}
    </Screen>
  );
}
