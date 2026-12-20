// The few pieces every screen is made of. One question, one answer, one action, and the rest behind one click.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { PageSite } from './site.ts';
import { AGENT, DETAILS } from './words.ts';

/**
 * Text that is the person's own: a file name, a board, code from their repo. It is always drawn as plain letters,
 * kept apart from text that runs the other way, and never counted as our words.
 */
export function Yours({ children }: { children: ReactNode }) {
  return <bdi>{children}</bdi>;
}

/** An address or a line of code may break after these signs, so it is cut between its parts and never inside a word. */
export const soft = (text: string): ReactNode[] =>
  text.split(/(?<=[/(,?&=])/).map((piece, i) => (
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {piece}
    </Fragment>
  ));

interface AgentProps {
  ready: NonNullable<PageSite['agent']>;
  label: string;
  prompt: string;
}

function AskAgent({ ready, label, prompt }: AgentProps) {
  const [ask, setAsk] = useState<Awaited<typeof ready>>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void ready.then(open => setAsk(() => open));
  }, [ready]);
  if (!ask) return null;
  const press = () => {
    setFailed(false);
    void ask(prompt).catch(() => setFailed(true));
  };
  return (
    <>
      <div className="acts-under">
        <button type="button" className="act act-quiet" onClick={press}>{label}</button>
      </div>
      {failed ? <p className="quiet" role="alert">{AGENT.failed}</p> : null}
    </>
  );
}

interface ScreenProps {
  /** Changes when the person lands somewhere new. The heading then takes the focus, so a keyboard starts at the top. */
  place: string;
  /** Goes up when the same place starts over, for example a check that runs again. The screen then opens as new. */
  turn?: number;
  /** Facts about where we are: the app, the board, the time. Data only. */
  status?: ReactNode;
  /** The one question, or the one answer when there is nothing left to ask. */
  ask: ReactNode;
  /** A short note beside the question, about how to read the picture. Its place is kept also while it is empty. */
  aside?: ReactNode;
  children?: ReactNode;
  /** The one main action, then any quiet ones. */
  actions?: ReactNode;
  /** Everything that is true but not needed to act. Closed until asked for. Escape closes it and gives the focus back. */
  details?: ReactNode;
  /** A quiet second way, under the main action. Only the first screen has one. */
  after?: ReactNode;
  /** A quiet action in its own row under Details. */
  under?: ReactNode;
  agent?: AgentProps | undefined;
}

export function Screen({ place, turn = 0, status, ask, aside, children, actions, details, after, under, agent }: ScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    setOpen(false);
    heading.current?.closest('#root')?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [place, turn]);
  useEffect(() => {
    if (open) document.getElementById(id)?.scrollIntoView({ block: 'nearest' });
  }, [id, open]);
  return (
    <main className="screen" data-place={place} onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        setOpen(false);
        more.current?.focus();
      }
    }}>
      <header className="mast">
        <svg className="stamp" aria-hidden="true" viewBox="0 0 24 20">
          <path d="M0 0H15L12 8H0ZM0 12H10L7 20H0ZM19 0H24V8H16ZM14 12H24V20H11Z" />
        </svg>
        {status ? <p className="status">{status}</p> : null}
      </header>
      {aside === undefined ? (
        <h1 className="ask" tabIndex={-1} ref={heading}>
          {ask}
        </h1>
      ) : (
        <div className="head">
          <h1 className="ask" tabIndex={-1} ref={heading}>
            {ask}
          </h1>
          <p className="aside">{aside}</p>
        </div>
      )}
      {children ? <div className="answer">{children}</div> : null}
      {actions || details || under || agent ? (
        <div className={after ? 'acts acts-inline' : 'acts'}>
          {actions}
          {details ? (
            <button type="button" className="act act-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} ref={more}>
              {DETAILS.open}
            </button>
          ) : null}
          {under ? <div className="acts-under">{under}</div> : null}
          {agent ? <AskAgent key={agent.prompt} {...agent} /> : null}
        </div>
      ) : null}
      {after}
      {details && open ? (
        <section id={id} className="more frame" aria-label={DETAILS.open}>
          {details}
        </section>
      ) : null}
    </main>
  );
}

interface ActProps {
  main?: boolean;
  onPress?: () => void;
  submit?: boolean;
  disabled?: boolean;
  children: ReactNode;
}

/** A button. `main` is the one thing to do next, and there is at most one on a screen. */
export function Act({ main = false, onPress, submit = false, disabled = false, children }: ActProps) {
  return (
    <button type={submit ? 'submit' : 'button'} className={main ? 'act act-main' : 'act'} onClick={onPress} disabled={disabled}>
      {children}
    </button>
  );
}

/** One named fact in Details. */
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * A result as a word and a shape, so it never hangs on colour. Solid: it holds. Hollow: it differs.
 * Dashed: not proven.
 */
export function Mark({ kind, children }: { kind: 'solid' | 'hollow' | 'dashed'; children: ReactNode }) {
  return <strong className={`mark mark-${kind}`}>{children}</strong>;
}

/** Reads each new result out once. The same words said twice in a row are read twice. */
export function Live({ said }: { said: { text: string; n: number } }) {
  return (
    <p className="sr" role="status" aria-live="polite" aria-atomic="true">
      <span key={said.n}>{said.text}</span>
    </p>
  );
}

/** Whole seconds since `since`, for a wait that is really happening. It stops when the wait does. */
export function Seconds({ since, now }: { since: number; now: () => number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = (): void => setSeconds(Math.max(0, Math.floor((now() - since) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since, now]);
  return <bdi className="seconds">{seconds} s</bdi>;
}
