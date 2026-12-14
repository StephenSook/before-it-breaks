import { useMemo, useSyncExternalStore } from 'react';
import type { Backend } from './calls.ts';
import { Flow, labelsOf, type State } from './flow.ts';
import { Live } from './parts.tsx';
import type { PageSite, StepProps } from './site.ts';
import { Change } from './steps/Change.tsx';
import { Filters } from './steps/Filters.tsx';
import { Find } from './steps/Find.tsx';
import { Hand } from './steps/Hand.tsx';
import { Open } from './steps/Open.tsx';
import { Pick } from './steps/Pick.tsx';
import { Prove } from './steps/Prove.tsx';
import { Receipt } from './steps/Receipt.tsx';
import { Stopped } from './steps/Stopped.tsx';
import { Watch } from './steps/Watch.tsx';

const STEPS: Record<State['stage'], (props: StepProps) => React.ReactNode> = {
  open: Open,
  find: Find,
  pick: Pick,
  prove: Prove,
  change: Change,
  receipt: Receipt,
  hand: Hand,
  watch: Watch,
  filters: Filters,
};

/**
 * One screen for where the person is now. A stop takes the place of the step until they act on it. What has to stand on
 * every screen of a result is drawn here, above the step.
 */
export function View(props: StepProps) {
  // The sample app goes from the first press to its answers by itself, so the board is there while it gets ready.
  const Step = props.state.stop ? Stopped : props.state.auto && props.state.proof === null ? Prove : STEPS[props.state.stage];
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
