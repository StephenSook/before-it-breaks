import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Backend } from './calls.ts';
import { Flow, labelsOf, type State } from './flow.ts';
import { Act, Live, Screen } from './parts.tsx';
import type { PageSite, StepProps } from './site.ts';
import { Change } from './steps/Change.tsx';
import { Filters } from './steps/Filters.tsx';
import { Find } from './steps/Find.tsx';
import { Open } from './steps/Open.tsx';
import { Pick } from './steps/Pick.tsx';
import { Prove } from './steps/Prove.tsx';
import { Receipt } from './steps/Receipt.tsx';
import { ReceiptItems } from './steps/ReceiptItems.tsx';
import { Repositories } from './steps/Repositories.tsx';
import { Stopped } from './steps/Stopped.tsx';
import { Watch } from './steps/Watch.tsx';
import { CHANGE, HAND } from './words.ts';

function Loading() {
  return <Screen place="loading" ask={HAND.loading} />;
}

function Unavailable({ state, flow }: StepProps) {
  return (
    <Screen
      place="failed"
      ask={HAND.failed}
      actions={
        <>
          {state.proof?.receipt ? <Act main onPress={() => flow.go('receipt')}>{CHANGE.receipt}</Act> : null}
          <Act onPress={flow.startAgain}>{HAND.again}</Act>
        </>
      }
    />
  );
}

const loadHand = () => import('./steps/Hand.tsx');
const STEPS: Record<State['stage'], (props: StepProps) => React.ReactNode> = {
  open: Open,
  repositories: Repositories,
  find: Find,
  pick: Pick,
  prove: Prove,
  change: Change,
  receipt: Receipt,
  receipts: ReceiptItems,
  // A static render has no effects and needs its screen up front.
  hand: typeof window === 'undefined' ? (await loadHand()).Hand : Loading,
  watch: Watch,
  filters: Filters,
};

/** Start at Same answer so the first handover button is ready for Tab. Other results can go there directly. */
function useSteps({ stage, proof }: State) {
  const [steps, setSteps] = useState(STEPS);
  const needed = proof?.verdict?.result === 'SAME' || stage === 'change' || stage === 'receipt' || stage === 'hand';
  useEffect(() => {
    // A later result can try again after a failed request. The browser keeps successful imports.
    if (!needed) return;
    let here = true;
    loadHand().then(
      ({ Hand }) => here && setSteps({ ...STEPS, hand: Hand }),
      () => here && setSteps({ ...STEPS, hand: Unavailable }),
    );
    return () => {
      here = false;
    };
  }, [needed]);
  return steps;
}

/**
 * One screen for where the person is now. A stop takes the place of the step until they act on it. What has to stand on
 * every screen of a result is drawn here, above the step.
 */
export function View(props: StepProps) {
  const steps = useSteps(props.state);
  // The sample app goes from the first press to its answers by itself, so the board is there while it gets ready.
  const Step = props.state.stop ? Stopped : props.state.auto && props.state.proof === null ? Prove : steps[props.state.stage];
  const labels = labelsOf(props.state);
  return (
    <>
      {labels.length > 0 ? (
        <p className="label" role="note">
          {labels.join(' ')}
        </p>
      ) : null}
      <Step {...props} />
      <Live said={props.state.said} />
    </>
  );
}

/** The page. It talks to the backend only through `calls`. */
export function App({ calls, site }: { calls: Backend; site: PageSite }) {
  const flow = useMemo(() => new Flow(calls, site), [calls, site]);
  const state = useSyncExternalStore(flow.subscribe, flow.read);
  return <View state={state} flow={flow} site={site} />;
}
