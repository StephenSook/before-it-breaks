import { useEffect, useState } from 'react';
import { callOf, readyBy } from '../flow.ts';
import type { StepProps } from '../site.ts';
import { EARLY, addToCalendar } from '../words.ts';

/**
 * How early the repair is ready, as one line beside the result. The line is a button: a press saves the day the call
 * stops as a calendar file. The days are counted from today and that day, each time the screen is drawn.
 */
export function Early({ state, site }: Pick<StepProps, 'state' | 'site'>) {
  const ready = readyBy(state, site.entries, site.now());
  const call = callOf(state);
  const [file, setFile] = useState<string | null>(null);
  const day = ready?.day ?? null;
  const days = ready?.days ?? 0;
  const { appName } = state;
  const proofId = state.proof?.proofId ?? '';
  // The part that writes the file comes after the page. The file is made before the press, because the frame lets a
  // download start only straight from one.
  useEffect(() => {
    if (day === null || !call) return undefined;
    let here = true;
    const summary = EARLY.event(`${call.call.method} ${call.call.path}`);
    const notes = EARLY.notes(appName, `${call.file}:${call.line}`, days);
    void import('../calendar.ts').then(({ icsOf }) => here && setFile(icsOf({ day, summary, notes, uid: proofId, stamp: site.now() })));
    return () => {
      here = false;
    };
  }, [day, days, call, appName, proofId, site]);
  if (!ready) return null;
  return (
    <button type="button" className="early" aria-label={`${EARLY.ready(ready.days)}. ${addToCalendar(ready.day)}`} title={addToCalendar(ready.day)} onClick={() => file !== null && site.download(EARLY.file, file)}>
      <span className="early-day" aria-hidden="true">
        {Number(ready.day.slice(8, 10))}
      </span>
      {EARLY.ready(ready.days)}
    </button>
  );
}
