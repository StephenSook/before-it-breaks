import { useState } from 'react';
import { callOf, offersCalls, typedInputs, type State } from '../flow.ts';
import { Act } from '../parts.tsx';
import type { PageSite, StepProps } from '../site.ts';
import { CALLS } from '../words.ts';

/** What the person has to type before the calls alone can be compared. Empty when nothing, or when it is not offered. */
export const callsNeed = (state: State, site: PageSite): ('id' | 'query')[] => {
  const call = callOf(state);
  return call && offersCalls(state) ? typedInputs(call, site.entries) : [];
};

/**
 * The way on for code that our checker can't run: compare the old call and the new call alone. When only the maker
 * of the code knows what the call asks about, they type it first. Nothing is shown where this can't be offered.
 */
export function CallsOnly({ state, flow, site, main = false }: StepProps & { main?: boolean }) {
  const [typed, setTyped] = useState<string[]>([]);
  if (!offersCalls(state)) return null;
  const need = callsNeed(state, site);
  if (need.length === 0) {
    return (
      <Act main={main} onPress={() => void flow.callsOnly()}>
        {CALLS.go}
      </Act>
    );
  }
  return (
    <form
      className="typed"
      onSubmit={(event) => {
        event.preventDefault();
        void flow.callsOnly(need.map((_, i) => (typed[i] ?? '').trim()));
      }}
    >
      {need.map((kind, i) => (
        <label key={i}>
          <span>{kind === 'id' ? CALLS.id : CALLS.query}</span>
          <input type="text" required autoComplete="off" spellCheck={false} value={typed[i] ?? ''} onChange={(event) => setTyped(need.map((_, at) => (at === i ? event.currentTarget.value : (typed[at] ?? ''))))} />
        </label>
      ))}
      <Act submit main={main}>
        {CALLS.go}
      </Act>
    </form>
  );
}
