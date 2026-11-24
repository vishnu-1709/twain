import { describe, expect, it } from 'vitest';
import { aadFor, deriveKey, newRecoveryCode, normaliseRecoveryCode, openText, passphraseStrength, PBKDF2_ITERATIONS, randomBytes, sealText } from '../../src/vault/crypto';
import { MemoryStore, Vault, VAULT_KEY, WrongPassphraseError, type StoredVault } from '../../src/vault/vault';
import { PERSONA } from './helpers';

const FAST = { iterations: 1000 };
const PASS = 'correct horse battery staple';

describe('vault crypto', () => {
  it('defaults match the spec', () => expect(PBKDF2_ITERATIONS).toBe(600000));
  it('round-trips with AAD; wrong AAD or tampering fails', async () => {
    const key = await deriveKey(PASS, randomBytes(16), 1000);
    const sealed = await sealText(key, 'ABCPR1234K', 'local', 'PAN', 1);
    expect(await openText(key, sealed, 'local', 'PAN')).toBe('ABCPR1234K');
    await expect(openText(key, sealed, 'local', 'AADHAAR')).rejects.toThrow();
    await expect(openText(key, sealed, 'other-uid', 'PAN')).rejects.toThrow();
    const ct = sealed.ct;
    const tampered = { ...sealed, ct: (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1) };
    await expect(openText(key, tampered, 'local', 'PAN')).rejects.toThrow();
    expect(aadFor('u', 'e', 2)).toEqual(new TextEncoder().encode('u|e|2'));
  });
  it('a fresh IV per record', async () => {
    const key = await deriveKey(PASS, randomBytes(16), 1000);
    const a = await sealText(key, 'same', 'local', 'X');
    const b = await sealText(key, 'same', 'local', 'X');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });
  it('one real 600k-iteration derivation works', async () => {
    const key = await deriveKey(PASS, randomBytes(16));
    expect(key.extractable).toBe(false);
  });
  it('recovery codes and strength hints', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[A-Z2-9]{5}(-[A-Z2-9]{5}){4}$/);
    expect(normaliseRecoveryCode(code.toLowerCase().replace(/-/g, ' '))).toBe(code);
    expect(passphraseStrength('short')).toBe('weak');
    expect(passphraseStrength('correct horse battery staple')).toBe('strong');
  });
});

describe('vault', () => {
  it('create, set, lock, unlock', async () => {
    const store = new MemoryStore();
    const { vault, recoveryCode } = await Vault.create(store, PASS, FAST);
    await vault.setMany({ FULL_NAME: PERSONA.FULL_NAME!, PAN: PERSONA.PAN! });
    expect(vault.get('PAN')).toBe(PERSONA.PAN);
    vault.lock();
    expect(vault.isLocked).toBe(true);
    expect(() => vault.get('PAN')).toThrow();
    const again = await Vault.unlock(store, PASS);
    expect(again.get('FULL_NAME')).toBe(PERSONA.FULL_NAME);
    expect(again.types().sort()).toEqual(['FULL_NAME', 'PAN']);
    const viaRecovery = await Vault.unlockWithRecovery(store, recoveryCode.toLowerCase());
    expect(viaRecovery.get('PAN')).toBe(PERSONA.PAN);
  });
  it('wrong passphrase and wrong recovery code fail', async () => {
    const store = new MemoryStore();
    await Vault.create(store, PASS, FAST);
    await expect(Vault.unlock(store, 'not the passphrase')).rejects.toThrow(WrongPassphraseError);
    await expect(Vault.unlockWithRecovery(store, 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA')).rejects.toThrow(WrongPassphraseError);
  });
  it('storage holds ciphertext only', async () => {
    const store = new MemoryStore();
    const { vault } = await Vault.create(store, PASS, FAST);
    await vault.setMany(PERSONA as Record<string, string>);
    const raw = JSON.stringify(await store.get(VAULT_KEY));
    for (const v of [PERSONA.PAN, PERSONA.AADHAAR, PERSONA.FULL_NAME, PERSONA.EMAIL]) expect(raw).not.toContain(v);
  });
  it('swapping two encrypted entries is detected (AAD binds the entry id)', async () => {
    const store = new MemoryStore();
    const { vault } = await Vault.create(store, PASS, FAST);
    await vault.setMany({ PAN: PERSONA.PAN!, IFSC: PERSONA.IFSC! });
    const s = (await store.get(VAULT_KEY)) as StoredVault;
    [s.entries.PAN, s.entries.IFSC] = [s.entries.IFSC!, s.entries.PAN!];
    await store.set(VAULT_KEY, s);
    await expect(Vault.unlock(store, PASS)).rejects.toThrow();
  });
  it('refuses never-fill types and short passphrases', async () => {
    const store = new MemoryStore();
    await expect(Vault.create(store, 'short', FAST)).rejects.toThrow();
    const { vault } = await Vault.create(store, PASS, FAST);
    await expect(vault.set('PASSWORD', 'hunter2')).rejects.toThrow();
  });
  it('change passphrase re-encrypts and issues a new recovery code', async () => {
    const store = new MemoryStore();
    const { vault, recoveryCode } = await Vault.create(store, PASS, FAST);
    await vault.set('EMAIL', PERSONA.EMAIL!);
    const newCode = await vault.changePassphrase('a different long passphrase');
    expect(newCode).not.toBe(recoveryCode);
    await expect(Vault.unlock(store, PASS)).rejects.toThrow();
    expect((await Vault.unlock(store, 'a different long passphrase')).get('EMAIL')).toBe(PERSONA.EMAIL);
    expect((await Vault.unlockWithRecovery(store, newCode)).get('EMAIL')).toBe(PERSONA.EMAIL);
  });
});
