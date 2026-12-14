import { useRef, useState, type FormEvent } from 'react';
import { readFolder, repoOf } from '../files.ts';
import { Act, Screen } from '../parts.tsx';
import { nextRetirement } from '../schedule.ts';
import type { StepProps } from '../site.ts';
import { OPEN, STOP, schedule } from '../words.ts';

/** The first screen. One question, one button for the sample app, and a quiet way in for the person's own app. */
export function Open({ state, flow, site }: StepProps) {
  const [mode, setMode] = useState<'address' | 'folder'>('address');
  const [problem, setProblem] = useState('');
  const address = useRef<HTMLInputElement>(null);
  const facts = nextRetirement(site.entries, site.now());

  const check = (event: FormEvent): void => {
    event.preventDefault();
    const repo = repoOf(address.current?.value ?? '');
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

  return (
    <Screen
      place="open"
      ask={OPEN.ask}
      actions={
        <Act main onPress={() => void flow.scan({ kind: 'sample' })}>
          {OPEN.sample}
        </Act>
      }
      after={
        mode === 'address' ? (
          <form className="own" onSubmit={check} noValidate>
            <label htmlFor="repo">{OPEN.own}</label>
            <div className="own-row">
              <input id="repo" ref={address} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="github.com/you/your-app" aria-describedby="own-problem" aria-invalid={problem !== ''} />
              <Act submit>{OPEN.check}</Act>
              <Act
                onPress={() => {
                  setProblem('');
                  setMode('folder');
                }}
              >
                {OPEN.folder}
              </Act>
            </div>
            <p id="own-problem" className="problem" role="alert">
              {problem}
            </p>
          </form>
        ) : (
          <div className="own">
            <p>{OPEN.folderSays}</p>
            <div className="own-row">
              <label className="act act-file">
                {OPEN.choose}
                <input type="file" className="sr" multiple onChange={(event) => void folder(event.currentTarget.files)} {...{ webkitdirectory: '' }} />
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
      <p className="lead">{state.gone ? STOP.gone : schedule(facts)}</p>
    </Screen>
  );
}
