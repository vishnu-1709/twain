import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import persona from '../../../../site/demo/persona.json';
import { maskValue } from '../../core/mask';
import { sensitivityOfField, type FieldType } from '../../core/types';
import { copy } from '../../shared/copy';
import { passphraseStrength } from '../../vault/crypto';
import { Vault, VAULT_FIELDS, WrongPassphraseError, type KeyValueStore } from '../../vault/vault';

const LABELS: Partial<Record<FieldType, string>> = {
  FULL_NAME: 'Full name', FIRST_NAME: 'First name', LAST_NAME: 'Last name', EMAIL: 'Email', PHONE: 'Phone',
  DOB: 'Date of birth', GENDER: 'Gender', ADDRESS_LINE: 'Address', CITY: 'City', STATE: 'State',
  PINCODE: 'PIN code', COUNTRY: 'Country', PAN: 'PAN', AADHAAR: 'Aadhaar', BANK_ACCOUNT: 'Bank account',
  IFSC: 'IFSC', ORG: 'College / company', ROLE: 'Role / occupation', URL: 'Website',
};

export const DEMO_PERSONA: Partial<Record<FieldType, string>> = Object.fromEntries(
  Object.entries(persona).filter(([k]) => !k.startsWith('_')),
) as Partial<Record<FieldType, string>>;

export function SetupScreen({ store, onReady, iterations }: { store: KeyValueStore; onReady: (v: Vault) => void; iterations?: number }) {
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [error, setError] = useState('');
  const strength = passphraseStrength(pass);

  if (code && vault) {
    return (
      <main class="screen" data-testid="recovery">
        <h2>{copy.vault.recovery}</h2>
        <p class="notice warn">{copy.vault.recoveryShown}</p>
        <div class="recovery" data-testid="recovery-code">
          {code}
        </div>
        <div class="btn-row">
          <button class="btn primary" onClick={() => onReady(vault)} data-testid="recovery-done">
            {copy.vault.recoveryDone}
          </button>
        </div>
      </main>
    );
  }

  const submit = async (e: Event) => {
    e.preventDefault();
    if (pass.length < 10) return setError(copy.vault.passphraseHint);
    if (pass !== confirm) return setError('Passphrases do not match.');
    setBusy(true);
    try {
      const r = await Vault.create(store, pass, iterations ? { iterations } : {});
      setVault(r.vault);
      setCode(r.recoveryCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errors.generic);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="screen">
      <p class="kicker">{copy.onboarding.step2}</p>
      <h2>{copy.vault.setup}</h2>
      <p class="muted">Your details are encrypted on this laptop with your passphrase. Twain cannot recover it without the recovery code.</p>
      <form onSubmit={submit} class="card" data-testid="setup-form">
        <label class="field">
          {copy.vault.passphrase}
          <input class="text" type="password" value={pass} onInput={(e) => setPass((e.target as HTMLInputElement).value)} autocomplete="new-password" data-testid="pass" />
        </label>
        <span class="muted">
          {copy.vault.passphraseHint} Strength: <strong>{copy.vault.strength[strength]}</strong>
        </span>
        <label class="field">
          Confirm passphrase
          <input class="text" type="password" value={confirm} onInput={(e) => setConfirm((e.target as HTMLInputElement).value)} autocomplete="new-password" data-testid="pass2" />
        </label>
        {error ? <p class="notice error">{error}</p> : null}
        <div class="btn-row">
          <button class="btn primary" type="submit" disabled={busy} data-testid="create-vault">
            {busy ? copy.common.loading : copy.vault.create}
          </button>
        </div>
      </form>
    </main>
  );
}

export function UnlockScreen({ store, onUnlock }: { store: KeyValueStore; onUnlock: (v: Vault) => void }) {
  const [secret, setSecret] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onUnlock(recovery ? await Vault.unlockWithRecovery(store, secret) : await Vault.unlock(store, secret));
    } catch (err) {
      setError(err instanceof WrongPassphraseError ? (recovery ? 'Wrong recovery code.' : copy.vault.wrong) : copy.errors.generic);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main class="screen">
      <h2>{copy.vault.locked}</h2>
      <form onSubmit={submit} class="card" data-testid="unlock-form">
        <label class="field">
          {recovery ? copy.vault.recovery : copy.vault.passphrase}
          <input class="text" type={recovery ? 'text' : 'password'} value={secret} onInput={(e) => setSecret((e.target as HTMLInputElement).value)} autocomplete="current-password" data-testid="unlock-pass" />
        </label>
        {error ? <p class="notice error">{error}</p> : null}
        <div class="btn-row">
          <button class="btn primary" type="submit" disabled={busy || !secret} data-testid="unlock">
            {busy ? copy.common.loading : copy.vault.unlock}
          </button>
          <button class="btn link" type="button" onClick={() => setRecovery(!recovery)}>
            {recovery ? copy.vault.passphrase : copy.vault.recoveryUse}
          </button>
        </div>
      </form>
    </main>
  );
}

export function VaultScreen({ vault, onLock, autoLockMinutes }: { vault: Vault; onLock: () => void; autoLockMinutes: number }) {
  const [entries, setEntries] = useState(vault.entries());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<FieldType, string>>>({});
  const [shown, setShown] = useState<Set<FieldType>>(new Set());
  const [msg, setMsg] = useState('');
  const empty = Object.keys(entries).length === 0;

  const save = async () => {
    for (const f of VAULT_FIELDS) {
      const v = draft[f];
      if (v !== undefined && v !== (entries[f] ?? '')) await vault.set(f, v);
    }
    setEntries(vault.entries());
    setEditing(false);
    setMsg(copy.vault.saved);
  };
  const loadPersona = async () => {
    await vault.setMany(DEMO_PERSONA);
    setEntries(vault.entries());
    setMsg(copy.vault.personaLoaded);
  };
  const toggle = (f: FieldType) => {
    const next = new Set(shown);
    if (next.has(f)) next.delete(f);
    else next.add(f);
    setShown(next);
  };

  return (
    <main class="screen" data-testid="vault">
      <div class="card-head">
        <h2>{copy.vault.title}</h2>
        <span class="muted">{copy.vault.autoLock(autoLockMinutes)}</span>
      </div>
      {msg ? <p class="notice ok" role="status">{msg}</p> : null}
      {empty && !editing ? <p class="muted">{copy.vault.empty}</p> : null}
      {editing ? (
        <form
          class="card"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {VAULT_FIELDS.map((f) => (
            <label class="field" key={f}>
              {LABELS[f] ?? f}
              <input
                class="text"
                value={draft[f] ?? entries[f] ?? ''}
                onInput={(e) => setDraft({ ...draft, [f]: (e.target as HTMLInputElement).value })}
                autocomplete="off"
                spellcheck={false}
              />
            </label>
          ))}
          <div class="btn-row">
            <button class="btn primary" type="submit">
              {copy.vault.save}
            </button>
            <button class="btn" type="button" onClick={() => setEditing(false)}>
              {copy.common.cancel}
            </button>
          </div>
        </form>
      ) : (
        <dl class="vault">
          {VAULT_FIELDS.filter((f) => entries[f]).map((f) => (
            <Fragment key={f}>
              <dt>{LABELS[f] ?? f}</dt>
              <dd>{shown.has(f) ? entries[f] : maskValue(entries[f]!, sensitivityOfField(f))}</dd>
              <button class="btn small link" onClick={() => toggle(f)} aria-label={`${shown.has(f) ? copy.vault.hide : copy.vault.show} ${LABELS[f] ?? f}`}>
                {shown.has(f) ? copy.vault.hide : copy.vault.show}
              </button>
            </Fragment>
          ))}
        </dl>
      )}
      {!editing ? (
        <div class="btn-row">
          <button class="btn primary" onClick={() => { setDraft({}); setEditing(true); }} data-testid="edit-vault">
            {copy.vault.edit}
          </button>
          <button class="btn" onClick={() => void loadPersona()} data-testid="load-persona">
            {copy.vault.loadPersona}
          </button>
          <button class="btn" onClick={onLock}>
            {copy.vault.lock}
          </button>
        </div>
      ) : null}
    </main>
  );
}
