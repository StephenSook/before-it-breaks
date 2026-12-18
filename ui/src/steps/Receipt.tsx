import { CHECKER_URL } from '@bib/contracts';
import { useEffect, useMemo, useState } from 'react';
import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { loadSquare, squareOf } from '../square.ts';
import { RECEIPT } from '../words.ts';

/** The square as plain blocks: dark on a white tile with a quiet border, so any phone can read it. */
export function Square({ text }: { text: string }) {
  const [loads, setLoads] = useState(0);
  // `loads` is there so that the square is tried again as soon as the part that draws it has come.
  const square = useMemo(() => squareOf(text), [text, loads]);
  useEffect(() => {
    let here = true;
    if (!square) void loadSquare().then(() => here && setLoads((n) => n + 1));
    return () => {
      here = false;
    };
  }, [square]);
  if (!square && loads > 0) return <span role="alert">{RECEIPT.failed}</span>;
  // An empty tile of the same size holds the place only while the code loads.
  if (!square) return <svg className="square" viewBox="0 0 1 1" aria-hidden="true" />;
  const { size, path } = square;
  return (
    <svg className="square" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={RECEIPT.square} shapeRendering="crispEdges">
      <rect className="square-tile" width={size} height={size} />
      <path className="square-ink" d={path} />
    </svg>
  );
}

/** The receipt. Anybody can check it with no account and no app, and we say plainly what it does not prove. */
export function Receipt({ state, flow, site }: StepProps) {
  const receipt = state.proof?.receipt ?? null;
  const link = receipt === null ? null : `${CHECKER_URL}${receipt}`;
  return (
    <Screen
      place="receipt"
      status={<Yours>{state.appName}</Yours>}
      ask={RECEIPT.ask}
      actions={
        <>
          <Act main onPress={() => flow.go('hand')}>
            {RECEIPT.hand}
          </Act>
          {link ? <Act onPress={() => site.open(link)}>{RECEIPT.open}</Act> : null}
        </>
      }
    >
      {link ? (
        <div className="receipt">
          <Square text={link} />
          <div data-print={RECEIPT.print}>
            <p className="lead">{RECEIPT.answer}</p>
            <p>{RECEIPT.signed}</p>
          </div>
        </div>
      ) : (
        <p>{RECEIPT.none}</p>
      )}
    </Screen>
  );
}
