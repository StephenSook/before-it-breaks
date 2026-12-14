import { useState } from 'react';
import type { StepResult, Which } from '@bib/contracts';
import { DotField } from '../DotField.tsx';
import { callOf, countsTotal, readsOf, reasonOf, type Proof } from '../flow.ts';
import { Act, Fact, Mark, Screen, Seconds, Yours } from '../parts.tsx';
import { entryOf } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { ASKED, DETAILS, DIFFERENT, NEXT, PICK, PROVE, VERDICT, callOnly, clock, number, why } from '../words.ts';

interface AnswerProps {
  label: string;
  which: Which;
  proof: Proof;
  now: () => number;
  /** A number to show in place of the read's own, while one item is hidden. */
  instead?: number | null | undefined;
  /** True when this code is meant to give a total, so an answer without one has lost it. */
  wantsTotal: boolean;
  /** How many items the board holds. The same in every frame, so the pictures can be compared. */
  total: number;
  onScale: (each: number) => void;
}

function Asking({ proof, now }: Pick<AnswerProps, 'proof' | 'now'>) {
  return <p className="wait">{PROVE.asking} <Seconds since={proof.since} now={now} /></p>;
}

/** One of the answers. Before the read comes back it shows a dash or the wait, never a number. */
function Answer({ label, which, proof, now, instead, wantsTotal, total, onScale }: AnswerProps) {
  const read: StepResult | undefined = proof.reads[which];
  const over = proof.verdict !== null || proof.notFinished;
  const off = read?.run.failures.some((failure) => failure.role === 'old-call' && failure.status === 410) ?? false;
  const shown = instead ?? read?.shown;
  const valid = read?.run.state === 'ok' && !off;
  const picture = valid ? shown ?? read.run.items : null;
  const missing = valid && wantsTotal && shown === null;
  // Wrong: the total is gone, one item is hidden, or the check found that this version gives another answer.
  const other = (which === 'new' ? proof.verdict : which === 'swap' ? proof.swap : null)?.result === 'DIFFERENT';
  const wrong = missing || instead != null || (valid && other);
  let value;
  if (proof.asking === which) {
    value = <p className="none" aria-hidden="true">-</p>;
  } else if (read === undefined) {
    // A read that failed outright, or one the proof never reached. A dash while there is still hope.
    value = proof.missing.includes(which) || over ? <p className="word">{PROVE.failed}</p> : <p className="none" aria-hidden="true">-</p>;
  } else if (off) {
    value = (
      <>
        <p className="word">{PROVE.off}</p>
        <p className="sub">
          <Yours>410</Yours>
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
          <Yours>{PROVE.rows(read.run.items)}</Yours>
        </p>
      </>
    );
  }
  return (
    <figure className="answer-box" data-which={which} data-wrong={wrong} data-long={shown != null && number(shown).length > 5}>
      <figcaption>{label}</figcaption>
      <div className="frame plot">
        {proof.asking === which ? <Asking proof={proof} now={now} /> : null}
        {picture !== null && Number.isSafeInteger(picture) && picture >= 0 ? (
          <DotField total={Math.max(total, picture)} lit={picture} marked={instead != null} onScale={onScale} />
        ) : null}
      </div>
      {value}
    </figure>
  );
}

/** The proof: three answers, our own count, then the verdict. Everything on it comes from a read that really ran. */
export function Prove({ state, flow, site }: StepProps) {
  // How many items one square stands for. The board says so itself once it is drawn, and only when it is more than one.
  const [each, setEach] = useState(1);
  const proof = state.proof;
  if (proof === null) return null;
  const call = callOf(state);
  const repair = state.repair?.kind === 'patched' ? state.repair : null;
  const reads = readsOf(proof);
  const reason = reasonOf(proof);
  const verdict = proof.verdict;
  const hidden = proof.hidden !== null && proof.hidden !== 'asking' ? proof.hidden : null;
  const line = reason ? why(reason, reads) : null;
  const first = proof.reads.old ?? proof.reads.new;
  const entry = call ? entryOf(site.entries, call) : undefined;
  const asApp = verdict?.cautions.includes('asked-as-you-not-as-the-app') ?? false;
  const wantsTotal = countsTotal(call);
  const previous = proof.reads.old;
  const baseline = previous?.run.state === 'ok' ? previous.shown : null;
  const total = wantsTotal && baseline !== null && Number.isSafeInteger(baseline) ? Math.max(0, baseline) : 0;
  const checking = proof.asking !== null && !['old', 'swap', 'new', 'walk'].includes(proof.asking);
  const common = { proof, now: site.now, wantsTotal, total, onScale: setEach };

  let result = null;
  let next = null;
  if (hidden) {
    if (hidden.caught) {
      const message = PROVE.caught;
      const boundary = message.lastIndexOf(' ') + 1;
      result = (
        <p className="say">
          {message.slice(0, boundary)}<strong className="mark caught">{message.slice(boundary)}</strong>
        </p>
      );
    } else {
      result = <p className="say">{PROVE.notCaught}</p>;
    }
    next = (
      <Act main onPress={flow.putBack}>
        {PROVE.putBack}
      </Act>
    );
  } else if (line) {
    result = (
      <>
        <Mark kind="dashed">{VERDICT['NOT PROVEN']}</Mark>
        <p className="say">{line.say}</p>
      </>
    );
    const canDo = line.next !== 'practice' || site.project !== null ? line.next : 'again';
    next = (
      <Act main onPress={() => void flow.next(canDo)}>
        {NEXT[canDo]}
      </Act>
    );
  } else if (verdict?.result === 'DIFFERENT') {
    result = (
      <>
        <Mark kind="hollow">{VERDICT.DIFFERENT}</Mark>
        <p className="say">{DIFFERENT}</p>
        {verdict.firstDifference ? (
          <dl className="frame difference">
            <dt>{PROVE.firstDifference}</dt>
            <dd>
              <Yours>{verdict.firstDifference.path}</Yours>
            </dd>
            <dt>{PROVE.was}</dt>
            <dd>
              <Yours>{verdict.firstDifference.old}</Yours>
            </dd>
            <dt>{PROVE.is}</dt>
            <dd>
              <Yours>{verdict.firstDifference.new}</Yours>
            </dd>
          </dl>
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
      <Mark kind="solid">{VERDICT.SAME}</Mark>
    );
    next = (
      <>
        <Act main onPress={() => void flow.next('change')}>
          {NEXT.change}
        </Act>
        {verdict.control === 'caught' ? (
          <Act onPress={() => void flow.hideOne()} disabled={proof.hidden === 'asking'}>
            {proof.hidden === 'asking' ? PROVE.hiding : PROVE.hide}
          </Act>
        ) : null}
      </>
    );
  }

  return (
    <Screen
      place="prove"
      status={
        <>
          <Yours>{state.appName}</Yours>
          {state.input ? <Yours>{state.input.label}</Yours> : null}
          {first ? <Yours>{PROVE.checked(clock(first.run.startedAt))}</Yours> : null}
        </>
      }
      ask={wantsTotal ? PROVE.askTotal : PROVE.askPlain}
      aside={each > 1 ? PROVE.scale(each) : ''}
      actions={next}
      details={
        <dl>
          {verdict?.cautions.includes('count-is-approximate') ? <p>{DETAILS.approximate}</p> : null}
          <p>{PICK.asYou}</p>
          {verdict?.control === 'caught' ? <p>{DETAILS.playback}</p> : null}
          <Fact name={DETAILS.question}>{state.input ? <Yours>{state.input.label}</Yours> : null}</Fact>
          {call ? (
            <Fact name={DETAILS.oldAddress}>
              <code>
                {call.call.method} {call.call.path}
              </code>
            </Fact>
          ) : null}
          {entry?.replacement ? (
            <Fact name={DETAILS.newAddress}>
              <code>
                {entry.replacement.method} {entry.replacement.path}
              </code>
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
                        {run.state}, {run.requests} requests, {run.items} items, {run.ms} ms{shown === null ? '' : `, ${number(shown)}`}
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
          <Fact name={DETAILS.points}>
            <Yours>{number(proof.pointsEstimate)}</Yours>
          </Fact>
          <Act onPress={flow.startAgain}>{DETAILS.again}</Act>
        </dl>
      }
    >
      <div className="answers" key={proof.attempt}>
        <Answer label={PROVE.old} which="old" {...common} />
        <Answer label={PROVE.swap} which="swap" {...common} />
        <Answer label={PROVE.fixed} which="new" {...common} instead={hidden?.short} />
        {repair?.holdsTotal ? (
 <figure className="answer-box" data-which="walk" data-wrong="false" data-long={proof.counted !== null && number(proof.counted).length > 5}>
            <figcaption>{PROVE.ours}</figcaption>
            <div className="frame plot">
              {proof.counted !== null ? (
                <DotField total={Math.max(total, proof.counted)} lit={proof.counted} onScale={setEach} />
              ) : null}
              {proof.asking === 'walk' && proof.counted === null ? <Asking proof={proof} now={site.now} /> : null}
            </div>
            {proof.counted !== null ? (
              <p className="num">{number(proof.counted)}</p>
            ) : (
              <p className="none" aria-hidden="true">
                -
              </p>
            )}
            {proof.asking === 'walk' && proof.counted !== null ? <Asking proof={proof} now={site.now} /> : null}
          </figure>
        ) : null}
      </div>
      {proof.slow ? <p className="quiet">{PROVE.slow}</p> : null}
      <div className="verdict">
        {checking ? <Asking proof={proof} now={site.now} /> : null}
        {result}
        {verdict && verdict.scope === 'call' && !hidden ? <p className="say">{callOnly(verdict)}</p> : null}
      </div>
    </Screen>
  );
}
