import { useState } from 'preact/hooks';
import type { Availability } from '../../ai/models';
import { copy } from '../../shared/copy';
import type { KeyValueStore, Vault } from '../../vault/vault';
import { SetupScreen } from './VaultScreens';

/** First run, under a minute: model check -> vault setup -> demo page. */
export function Onboarding({
  availability,
  mock,
  progress,
  store,
  demoUrl,
  onDone,
  iterations,
  onDownload,
}: {
  availability: Availability | null;
  mock: boolean;
  progress: number | null;
  store: KeyValueStore;
  demoUrl: string;
  onDone: (v: Vault, openDemo: boolean) => void;
  iterations?: number;
  /** Present when Chrome can download the on-device model (needs a click). */
  onDownload?: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [vault, setVault] = useState<Vault | null>(null);

  const steps = [copy.onboarding.step1, copy.onboarding.step2, copy.onboarding.step3];
  const header = (
    <ol class="timeline" aria-label="Setup steps" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
      {steps.map((s, i) => (
        <li key={s} class={i + 1 < step ? 'done' : i + 1 === step ? 'active' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );

  if (step === 1) {
    const state = availability?.onDevice;
    const line = mock ? copy.onboarding.modelMock : state === 'available' ? copy.onboarding.modelOk : state === 'downloading' ? copy.status.downloading(Math.round((progress ?? 0) * 100)) : copy.onboarding.modelMissing;
    return (
      <main class="screen" data-testid="onboarding">
        {header}
        <h2>{copy.app.name}</h2>
        <p>{copy.app.tagline}</p>
        <p class={`notice ${state === 'available' ? 'ok' : 'warn'}`} role="status" data-testid="model-check">
          {line}
        </p>
        {state === 'downloading' ? <progress max={1} value={progress ?? 0} aria-label="Model download" style={{ width: '100%' }} /> : null}
        <div class="btn-row">
          <button class="btn primary" onClick={() => setStep(2)} data-testid="onboarding-next">
            {copy.onboarding.next}
          </button>
          {onDownload && state !== 'downloading' ? (
            <button class="btn" onClick={onDownload} data-testid="download-model">
              {copy.panel.download}
            </button>
          ) : null}
        </div>
      </main>
    );
  }
  if (step === 2) {
    return (
      <div>
        <div style={{ padding: 'var(--s4) var(--s4) 0' }}>{header}</div>
        <SetupScreen
          store={store}
          {...(iterations ? { iterations } : {})}
          onReady={(v) => {
            setVault(v);
            setStep(3);
          }}
        />
      </div>
    );
  }
  return (
    <main class="screen">
      {header}
      <h2>{copy.onboarding.step3}</h2>
      <p class="muted">Load the demo persona, then open the demo KYC form and ask Twain to fill it.</p>
      <div class="btn-row">
        <button class="btn primary" onClick={() => onDone(vault!, true)} data-testid="open-demo">
          {copy.onboarding.openDemo}
        </button>
        <button class="btn" onClick={() => onDone(vault!, false)} data-testid="onboarding-done">
          {copy.onboarding.done}
        </button>
      </div>
      <p class="muted mono">{demoUrl}</p>
    </main>
  );
}
