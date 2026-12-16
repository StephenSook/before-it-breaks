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
  /** The file, and the result and day it was made for. A file of another result is never the one that is saved. */
  const [file, setFile] = useState<{ of: string; text: string | null } | null>(null);
  const day = ready?.day ?? null;
  const days = ready?.days ?? 0;
  const { appName } = state;
  const proofId = state.proof?.proofId ?? '';
  const of = `${proofId} ${day} ${days}`;
  // The part that writes the file comes after the page. The file is made before the press, because the frame lets a
  // download start only straight from one. Until it is there the line can't be pressed, and it stays so if that part
  // never comes: a press that did nothing would look like a file that was saved.
  useEffect(() => {
    if (day === null || !call) return undefined;
    let here = true;
    const facts = { day, days, app: appName, where: `${call.file}:${call.line}`, call: `${call.call.method} ${call.call.path}`, uid: proofId, stamp: site.now() };
    import('../calendar.ts').then(
      ({ stopDayFile }) => here && setFile({ of, text: stopDayFile(facts) }),
      () => here && setFile({ of, text: null }),
    );
    return () => {
      here = false;
    };
  }, [day, days, call, appName, proofId, site, of]);
  if (!ready) return null;
  if (file?.of === of && file.text === null) return <span className="early" role="alert">{EARLY.ready(ready.days)}. {EARLY.failed}</span>;
  const made = file?.of === of ? file.text : null;
  return (
    <button type="button" className="early" aria-label={`${EARLY.ready(ready.days)}. ${addToCalendar(ready.day)}`} title={addToCalendar(ready.day)} disabled={made === null} onClick={() => made !== null && site.download(EARLY.file, made)}>
      <span className="early-day" aria-hidden="true">
        {Number(ready.day.slice(8, 10))}
      </span>
      {EARLY.ready(ready.days)}
    </button>
  );
}
