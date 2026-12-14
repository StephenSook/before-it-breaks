import { makeInvoke } from '@forge/bridge';
import { useEffect, useState } from 'react';

type Backend = { engineVersion: () => { engine: string; commit: string } };
const backend = makeInvoke<Backend>();

export function App() {
  const [line, setLine] = useState('Asking the engine for its version.');

  useEffect(() => {
    backend('engineVersion').then(
      ({ engine, commit }) => setLine(`Engine ${engine}, build ${commit}`),
      () => setLine('The engine did not answer. Reload the page to try again.'),
    );
  }, []);

  return (
    <main>
      <h1>Before It Breaks</h1>
      <p>{line}</p>
    </main>
  );
}
