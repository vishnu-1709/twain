import { useEffect, useState } from 'preact/hooks';
import { copy } from '../shared/copy';
import { initFirebase, type FirebaseStatus } from '../firebase/init';

function statusLine(s: FirebaseStatus | null): string {
  if (!s) return copy.common.loading;
  switch (s.state) {
    case 'mock':
      return copy.status.mock;
    case 'not-configured':
      return copy.status.notConfigured;
    case 'ready':
      return copy.status.ready;
    case 'error':
      return copy.status.firebaseError(s.message);
  }
}

export function App() {
  const [fb, setFb] = useState<FirebaseStatus | null>(null);
  useEffect(() => {
    initFirebase().then(setFb);
  }, []);
  return (
    <main data-testid="panel">
      <header class="mono">{copy.app.taskHeader(1)}</header>
      <h1>{copy.app.name}</h1>
      <p>{copy.app.tagline}</p>
      <p class="mono" data-testid="status">
        {statusLine(fb)}
      </p>
    </main>
  );
}
