import { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import ForgeReconciler from '@forge/react';
import { check, close, load, type Calls, type Screen } from './flow.ts';
import { Panel, type Typed } from './Panel.tsx';

// The panel on a Jira work item. It asks our backend what to show and draws it with Jira's own parts.

/** Each call is one function of our backend with the same name. Its types are the shared ones. */
const ask = invoke as (name: keyof Calls, input: object) => Promise<never>;
const calls: Calls = {
  panel: input => ask('panel', input),
  checkShipped: input => ask('checkShipped', input),
  closeWork: input => ask('closeWork', input),
};

function App() {
  const [screen, setScreen] = useState<Screen>({ at: 'loading' });
  const [typed, setTyped] = useState<Typed>({ commit: '', proofId: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void load(calls).then(setScreen);
  }, []);
  /** One press at a time. The screen that comes back replaces the one that was pressed. */
  const press = (step: () => Promise<Screen>) => {
    if (busy) return;
    setBusy(true);
    void step().then(setScreen).finally(() => setBusy(false));
  };
  const view = screen.at === 'view' ? screen.view : undefined;
  return (
    <Panel
      screen={screen} typed={typed} busy={busy} onType={setTyped}
      onCheck={() => view && press(() => check(calls, view, typed))}
      onClose={closeId => view && press(() => close(calls, view, closeId))}
    />
  );
}

ForgeReconciler.render(<App />);
