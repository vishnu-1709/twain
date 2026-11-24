import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AutoLock, DEFAULT_AUTO_LOCK_MINUTES } from '../../src/vault/autoLock';
import { fromSyncDoc, isValidSyncDoc, mergeLWW, toSyncDoc, vaultSyncDocs } from '../../src/vault/sync';
import { MemoryStore, Vault, VAULT_KEY, type StoredVault } from '../../src/vault/vault';
import { PERSONA } from './helpers';

const PASS = 'correct horse battery staple';
const FAST = { iterations: 1000 };

describe('auto-lock', () => {
  it('defaults to 15 minutes and locks after idle time', () => {
    const a = new AutoLock(undefined, 0);
    expect(a.minutes).toBe(DEFAULT_AUTO_LOCK_MINUTES);
    expect(a.shouldLock(14 * 60_000)).toBe(false);
    expect(a.shouldLock(15 * 60_000)).toBe(true);
  });
  it('activity resets the timer; minutes are clamped', () => {
    const a = new AutoLock(5, 0);
    a.touch(4 * 60_000);
    expect(a.shouldLock(8 * 60_000)).toBe(false);
    expect(a.remainingMs(8 * 60_000)).toBe(60_000);
    a.setMinutes(0);
    expect(a.minutes).toBe(1);
    a.setMinutes(1000);
    expect(a.minutes).toBe(240);
  });
  it('locking wipes keys and decrypted values from memory', async () => {
    const { vault } = await Vault.create(new MemoryStore(), PASS, FAST);
    await vault.set('PAN', PERSONA.PAN!);
    vault.lock();
    expect(vault.isLocked).toBe(true);
    expect(() => vault.entries()).toThrow();
    await expect(vault.sealBlob('tasks', [])).rejects.toThrow();
  });
});

describe('encrypted blobs (settings, tasks, audit)', () => {
  it('round-trip; storage holds ciphertext only; survive unlock and passphrase change', async () => {
    const store = new MemoryStore();
    const { vault } = await Vault.create(store, PASS, FAST);
    const tasks = [{ title: 'Sign the offer letter', due: '2026-12-20' }];
    await vault.sealBlob('tasks', tasks);
    await vault.sealBlob('audit', { tasks: [{ id: 42, request: 'fill <PAN_1>' }] });
    expect(JSON.stringify(await store.get('blob:tasks'))).not.toContain('offer letter');
    const again = await Vault.unlock(store, PASS);
    expect(await again.openBlob('tasks')).toEqual(tasks);
    expect(await again.openBlob('missing')).toBeNull();
    await again.changePassphrase('another long passphrase');
    const third = await Vault.unlock(store, 'another long passphrase');
    expect(await third.openBlob('tasks')).toEqual(tasks);
  });
  it('tampered or swapped blobs fail to open', async () => {
    const store = new MemoryStore();
    const { vault } = await Vault.create(store, PASS, FAST);
    await vault.sealBlob('tasks', ['a']);
    await vault.sealBlob('audit', ['b']);
    const t = await store.get('blob:tasks');
    await store.set('blob:audit', t);
    await expect(vault.openBlob('audit')).rejects.toThrow();
  });
  it('rejects odd blob names', async () => {
    const { vault } = await Vault.create(new MemoryStore(), PASS, FAST);
    await expect(vault.sealBlob('../x', 1)).rejects.toThrow();
  });
});

describe('sync documents', () => {
  it('vault becomes valid ciphertext-only docs', async () => {
    const store = new MemoryStore();
    const { vault } = await Vault.create(store, PASS, FAST);
    await vault.setMany({ PAN: PERSONA.PAN!, FULL_NAME: PERSONA.FULL_NAME! });
    const docs = vaultSyncDocs((await store.get(VAULT_KEY)) as StoredVault);
    expect(Object.keys(docs).sort()).toEqual(['entry-FULL_NAME', 'entry-PAN', 'key-pass', 'key-recovery']);
    for (const d of Object.values(docs)) expect(isValidSyncDoc(d)).toBe(true);
    const all = JSON.stringify(docs);
    expect(all).not.toContain(PERSONA.PAN);
    expect(all).not.toContain('Raman');
  });
  it('round-trips the sealed shape', () => {
    const d = toSyncDoc({ ct: 'QUJD', iv: 'AAAAAAAAAAAAAAAA', v: 3 }, 'c2FsdA==', 10);
    expect(fromSyncDoc(d)).toEqual({ sealed: { ct: 'QUJD', iv: 'AAAAAAAAAAAAAAAA', v: 3 }, salt: 'c2FsdA==', updatedAt: 10 });
  });
  it('rejects extra fields and bad shapes (mirrors firestore.rules)', () => {
    const ok = { ciphertext: 'QUJD', iv: 'AAAAAAAAAAAAAAAA', salt: '', v: 1, updatedAt: 1 };
    expect(isValidSyncDoc(ok)).toBe(true);
    expect(isValidSyncDoc({ ...ok, plaintext: 'PAN' })).toBe(false);
    expect(isValidSyncDoc({ ...ok, iv: 'short' })).toBe(false);
    expect(isValidSyncDoc({ ...ok, v: 0 })).toBe(false);
    expect(isValidSyncDoc({ ...ok, ciphertext: 'not base64!' })).toBe(false);
  });
  it('last write wins', () => {
    const a = { updatedAt: 1, v: 5 };
    const b = { updatedAt: 2, v: 1 };
    expect(mergeLWW(a, b).from).toBe('remote');
    expect(mergeLWW(b, a).from).toBe('local');
    expect(mergeLWW({ updatedAt: 2, v: 1 }, { updatedAt: 2, v: 2 }).from).toBe('remote');
    expect(mergeLWW(a, null).from).toBe('local');
    expect(mergeLWW(null, null).from).toBe('none');
  });
});

describe('firestore.rules (static checks; emulator tests are TODO(setup))', () => {
  const rules = readFileSync(new URL('../../../firebase/firestore.rules', import.meta.url), 'utf8');
  it('owner-only access under users/{uid}', () => {
    expect(rules).toContain('match /users/{uid}/{collection}/{docId}');
    expect(rules).toMatch(/request\.auth\.uid == uid/);
  });
  it('only the ciphertext shape is writable and everything else is closed', () => {
    expect(rules).toContain("hasOnly(['ciphertext', 'iv', 'salt', 'v', 'updatedAt'])");
    expect(rules).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  });
});
