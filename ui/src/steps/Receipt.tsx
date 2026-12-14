import { CHECKER_URL } from '@bib/contracts';
import QRCode from 'qrcode';
import { useMemo } from 'react';
import { Act, Screen, Yours } from '../parts.tsx';
import type { StepProps } from '../site.ts';
import { RECEIPT } from '../words.ts';

/** The square as plain blocks: dark on a white tile with a quiet border, so any phone can read it. */
function Square({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let y = 0; y < modules.size; y += 1) for (let x = 0; x < modules.size; x += 1) if (modules.get(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: modules.size + 8, path: d };
  }, [text]);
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
          <div>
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
