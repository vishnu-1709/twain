import { useEffect, useState } from 'preact/hooks';
import type { SelfTestRow } from '../../ai/selfTest';
import { copy } from '../../shared/copy';
import { Badge } from '../components/ui';
import type { StrictSetting } from '../controller';

export type Theme = 'system' | 'light' | 'dark';

export interface SettingsProps {
  theme: Theme;
  onTheme: (t: Theme) => void;
  strict: StrictSetting;
  onStrict: (s: StrictSetting) => void;
  autoLockMinutes: number;
  onAutoLock: (m: number) => void;
  onClearData: () => void;
  onExportAudit: () => void;
  onSelfTest: () => Promise<SelfTestRow[]>;
  /** Present when Chrome can download the on-device model (needs a click). */
  onDownload?: () => void;
  status?: string;
  details: boolean;
  onDetails: (on: boolean) => void;
  radarEnabled: boolean;
  onRadar: (on: boolean) => void;
  onClearRadar: () => void;
  /** Site permissions (optional host access granted at runtime). */
  listSites?: () => Promise<string[]>;
  removeSite?: (origin: string) => Promise<void>;
}

export function SettingsScreen(p: SettingsProps) {
  const [sites, setSites] = useState<string[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [rows, setRows] = useState<SelfTestRow[] | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void p.listSites?.().then(setSites);
  }, []);

  return (
    <main class="screen" data-testid="settings">
      <h2>{copy.settings.title}</h2>
      {msg ? <p class="notice ok" role="status">{msg}</p> : null}

      <section class="card">
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '6px' }}>
          <legend class="kicker">{copy.settings.theme}</legend>
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <label key={t} style={{ display: 'flex', gap: '8px' }}>
              <input type="radio" name="theme" checked={p.theme === t} onChange={() => p.onTheme(t)} />
              {copy.settings.themes[t]}
            </label>
          ))}
        </fieldset>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '6px' }}>
          <legend class="kicker">{copy.strict.setting}</legend>
          {(['auto', 'always', 'off'] as StrictSetting[]).map((s) => (
            <label key={s} style={{ display: 'flex', gap: '8px' }}>
              <input type="radio" name="strict" checked={p.strict === s} onChange={() => p.onStrict(s)} data-testid={`strict-${s}`} />
              {copy.strict.settings[s]}
            </label>
          ))}
        </fieldset>
        <label style={{ display: 'flex', gap: '8px', alignItems: 'baseline' }}>
          <input type="checkbox" checked={p.details} onChange={(e) => p.onDetails((e.target as HTMLInputElement).checked)} data-testid="settings-details" />
          <span>
            {copy.flow.showDetails}
            <span class="hint" style={{ display: 'block' }}>{copy.flow.detailsHelp}</span>
          </span>
        </label>
        <label class="field">
          {copy.settings.autoLock}
          <input class="text" type="number" min={1} max={240} value={p.autoLockMinutes} onChange={(e) => p.onAutoLock(Number((e.target as HTMLInputElement).value) || 15)} style={{ maxWidth: '120px' }} />
        </label>
        <p class="muted">{copy.settings.shortcut}</p>
      </section>

      <section class="card">
        <h3>{copy.settings.sites}</h3>
        {sites.length === 0 ? <p class="muted">{copy.settings.noSites}</p> : null}
        {sites.map((s) => (
          <div class="btn-row" key={s} style={{ justifyContent: 'space-between' }}>
            <span class="mono">{s}</span>
            <button
              class="btn small"
              onClick={async () => {
                await p.removeSite?.(s);
                setSites(sites.filter((x) => x !== s));
              }}
            >
              {copy.settings.revoke}
            </button>
          </div>
        ))}
      </section>

      <section class="card">
        <h3>{copy.radar.setting}</h3>
        <p class="muted">{copy.radar.settingHelp}</p>
        <label style={{ display: 'flex', gap: '8px' }}>
          <input type="checkbox" checked={p.radarEnabled} onChange={(e) => p.onRadar((e.target as HTMLInputElement).checked)} data-testid="radar-toggle" />
          {copy.radar.enable}
        </label>
        <div class="btn-row">
          <button
            class="btn small"
            onClick={() => {
              p.onClearRadar();
              setMsg(copy.radar.cleared);
            }}
          >
            {copy.radar.clear}
          </button>
        </div>
      </section>

      {p.onDownload ? (
        <section class="card">
          <h3>{copy.panel.downloadTitle}</h3>
          <p class="muted">{copy.panel.downloadHelp}</p>
          <div class="btn-row">
            <button class="btn" onClick={p.onDownload} data-testid="download-model">
              {copy.panel.download}
            </button>
          </div>
        </section>
      ) : null}

      <section class="card">
        <h3>Self-test</h3>
        <p class="muted">One tiny call per inference mode. No personal data.</p>
        <div class="btn-row">
          <button class="btn" onClick={() => void p.onSelfTest().then(setRows)} data-testid="self-test">
            Run self-test
          </button>
        </div>
        {rows ? (
          <table class="review">
            <tbody>
              {rows.map((r) => (
                <tr key={r.mode}>
                  <td class="mono">{r.mode}</td>
                  <td>{r.ok ? <Badge source={r.source} /> : <span class="muted">{r.error}</span>}</td>
                  <td class="mono">{r.ms !== undefined ? `${r.ms} ms` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      <section class="card">
        <div class="btn-row">
          <button class="btn" onClick={p.onExportAudit}>
            {copy.settings.exportAudit}
          </button>
          {!confirmClear ? (
            <button class="btn" onClick={() => setConfirmClear(true)}>
              {copy.settings.clear}
            </button>
          ) : (
            <>
              <span class="muted">Deletes the vault, tasks and log on this laptop. Cannot be undone.</span>
              <button
                class="btn primary"
                onClick={() => {
                  p.onClearData();
                  setMsg(copy.settings.cleared);
                  setConfirmClear(false);
                }}
              >
                {copy.settings.clear}
              </button>
              <button class="btn link" onClick={() => setConfirmClear(false)}>
                {copy.common.cancel}
              </button>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
