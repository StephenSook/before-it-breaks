import { useEffect, useRef, useState, type FormEvent } from 'react';
import { readFolder, repoOf } from '../files.ts';
import { Act, Screen } from '../parts.tsx';
import { nextRetirement } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { OPEN, STOP, WATCH, schedule } from '../words.ts';
import { FiltersLine } from './Filters.tsx';

/** The first screen. One question, one button for the sample app, and a quiet way in for the person's own app. */
export function Open({ state, flow, site }: StepProps) {
  const [mode, setMode] = useState<'address' | 'folder' | 'pull-request'>('address');
  const pull = mode === 'pull-request';
  const [problem, setProblem] = useState('');
  const address = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const previous = useRef(mode);
  const facts = nextRetirement(site.entries, site.now());

  useEffect(() => void flow.peekWatch(), [flow]);
  useEffect(() => void flow.peekFilters(), [flow]);

  useEffect(() => {
    if (previous.current === mode) return;
    previous.current = mode;
    (mode === 'folder' ? chooser : address).current?.focus();
  }, [mode]);

  const check = (event: FormEvent): void => {
    event.preventDefault();
    const url = address.current?.value.trim() ?? '';
    if (pull || /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\//.test(url)) return void flow.scan({ kind: 'pull-request', url });
    const repo = repoOf(url);
    if (repo === null) {
      setProblem(OPEN.badAddress);
      address.current?.focus();
      return;
    }
    void flow.scan({ kind: 'repo', ...repo });
  };

  const folder = async (list: FileList | null): Promise<void> => {
    if (list === null || list.length === 0) return;
    const picked = Array.from(list, (file) => ({ path: file.webkitRelativePath || file.name, size: file.size, text: () => file.text() }));
    const read = await readFolder(picked);
    if (!read.ok) return setProblem(read.problem === 'too-big' ? OPEN.tooBig : OPEN.noCode);
    void flow.scan({ kind: 'files', files: read.files }, read.left, read.held);
  };

  const receipts = mode === 'address' && flow.readsReceipts();
  const full = mode === 'address' && state.watch && state.saved.list?.hits.length;
  return (
    <Screen
      place="open"
      status={receipts ? (
        <button type="button" className="link" onClick={() => void flow.toReceipts()}>{state.gone ? 'Jira receipts' : OPEN.receipts}</button>
      ) : full ? undefined : 'Before It Breaks'}
      ask={pull ? OPEN.pullAsk : OPEN.ask}
      actions={mode === 'address' && (
        <>
          <Act main onPress={() => void flow.sample()}>
            {receipts && full ? 'Try sample' : OPEN.sample}
          </Act>
          {/* Offered only once our backend has given the daily read, so it never leads nowhere. */}
          {state.watch === null ? null : <Act onPress={() => flow.go('watch')}>{WATCH.go}</Act>}
        </>
      )}
      after={
        mode !== 'folder' ? (
          <form key={mode} className={pull ? 'own folder' : 'own'} onSubmit={check} noValidate>
            {pull ? <p>{OPEN.pullSays}</p> : null}
            <label htmlFor="repo">{pull ? OPEN.pullLabel : OPEN.own}</label>
            <div className="own-row">
              <input id="repo" ref={address} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder={pull ? 'https://github.com/me/app/pull/1' : 'github.com/you/your-app'} aria-describedby="own-problem" aria-invalid={problem !== ''} />
              <Act main={pull} submit>{OPEN.check}</Act>
              {pull ? <Act onPress={() => setMode('address')}>{OPEN.back}</Act> : (
                <>
                  <Act onPress={() => { setProblem(''); setMode('folder'); }}>{OPEN.folder}</Act>
                  <Act onPress={() => { setProblem(''); setMode('pull-request'); }}>{OPEN.pull}</Act>
                  <Act onPress={() => flow.go('repositories')}>{OPEN.repositories}</Act>
                </>
              )}
            </div>
            <p id="own-problem" className="problem" role="alert">
              {problem}
            </p>
          </form>
        ) : (
          <div className="own folder">
            <p id="folder-notice">{OPEN.folderSays}</p>
            <div className="own-row">
              <label className="act act-main act-file">
                {OPEN.choose}
                <input ref={chooser} type="file" className="sr" aria-describedby="folder-notice" multiple onChange={(event) => void folder(event.currentTarget.files)} {...{ webkitdirectory: '' }} />
              </label>
              <Act
                onPress={() => {
                  setProblem('');
                  setMode('address');
                }}
              >
                {OPEN.back}
              </Act>
            </div>
            <p className="problem" role="alert">
              {problem}
            </p>
          </div>
        )
      }
    >
      <div className="frame fracture" aria-hidden="true">
        <svg viewBox="0 0 320 320">
          <defs>
            <pattern id="grain" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.35" />
            </pattern>
            <pattern id="shade" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.75" />
            </pattern>
          </defs>
          <rect width="320" height="320" fill="url(#shade)" />
          <g transform="translate(160 160) scale(.92) skewY(-18) translate(-174 -150)">
            <path fill="url(#grain)" d="M24 72H180L159 135H24ZM24 172H147L126 235H24ZM211 86H296V149H190ZM178 186H296V249H157Z" />
            <path d="M24 72L52 51H215L180 72ZM24 172L52 151H181L147 172ZM211 86L245 65H324L296 86ZM178 186L212 165H324L296 186Z" />
            <path className="facet" d="M180 72L215 51L194 114L159 135ZM147 172L181 151L160 214L126 235ZM296 86L324 65V128L296 149ZM296 186L324 165V228L296 249Z" />
          </g>
        </svg>
      </div>
      {mode === 'address' && !problem ? (
        <p className="lead">
          {state.gone ? STOP.gone : schedule(facts)}
          {/* One small line about the person's own saved filters, only when a change at Atlassian reaches one. */}
          <FiltersLine saved={state.saved} now={site.now()} onPress={() => void flow.toFilters('open')} />
        </p>
      ) : null}
    </Screen>
  );
}
