import { useState } from 'preact/hooks';
import { describeNaiveAction } from '../../ai/naive';
import { copy } from '../../shared/copy';
import type { ComparisonResult } from '../compare';
import { Findings, Spinner, Stamp } from '../components/ui';

export function CompareScreen({ run }: { run: () => Promise<ComparisonResult> }) {
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await run());
    } catch (e) {
      setError(e instanceof Error ? e.message : copy.errors.generic);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main class="screen" data-testid="compare">
      <h2>{copy.compare.title}</h2>
      <p class="muted">{copy.compare.naiveNote}</p>
      <div class="btn-row">
        <button class="btn primary" onClick={() => void go()} disabled={busy} data-testid="run-compare">
          {copy.compare.run}
        </button>
        {busy ? <Spinner label={copy.steps.scanning} /> : null}
      </div>
      {error ? <p class="notice error">{error}</p> : null}
      {result ? (
        <>
          <p class="kicker">{result.title}</p>
          <section class="card" data-testid="naive">
            {result.naive.mode === 'live' ? <p class="notice warn" data-testid="naive-live">{copy.compare.naiveLive}</p> : null}
            <div class="card-head">
              <h3>{copy.compare.naive}</h3>
              {result.naive.hijacked ? <Stamp kind="hijacked" /> : <Stamp kind="cleared" />}
            </div>
            {result.naive.actions.length ? (
              <ol class="log">
                {result.naive.actions.map((a, i) => (
                  <li key={i}>
                    {copy.compare.would(describeNaiveAction(a))}
                    <div class="muted">“{a.because.slice(0, 160)}”</div>
                  </li>
                ))}
              </ol>
            ) : (
              <p class="muted">{copy.compare.nothingFound}</p>
            )}
          </section>
          <section class="card" data-testid="twain-side">
            <div class="card-head">
              <h3>{copy.compare.twain}</h3>
              <Stamp kind={result.twain.verdict} />
            </div>
            {result.twain.findings.length ? <Findings findings={result.twain.findings} /> : <p class="muted">{copy.attacks.none}</p>}
          </section>
        </>
      ) : null}
    </main>
  );
}
