// Local encrypted vault. A random data key encrypts each entry; the data key is wrapped twice:
// by the passphrase key and by the recovery-code key. Only ciphertext is stored.
import { FIELD_TYPES, type FieldType } from '../core/types';
import {
  fromB64,
  importDataKey,
  newDataKeyBytes,
  newRecoveryCode,
  normaliseRecoveryCode,
  open,
  openText,
  PBKDF2_ITERATIONS,
  randomBytes,
  SALT_BYTES,
  seal,
  sealText,
  toB64,
  aadFor,
  deriveKey,
  type Sealed,
} from './crypto';

export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  data = new Map<string, unknown>();
  async get(k: string) {
    return structuredClone(this.data.get(k));
  }
  async set(k: string, v: unknown) {
    this.data.set(k, structuredClone(v));
  }
  async remove(k: string) {
    this.data.delete(k);
  }
}

export interface StoredVault {
  version: 1;
  uid: string;
  iterations: number;
  passSalt: string;
  recoverySalt: string;
  wrappedByPass: Sealed;
  wrappedByRecovery: Sealed;
  entries: Partial<Record<FieldType, Sealed>>;
  /** Names of encrypted blobs stored under `blob:<name>`. */
  blobs?: string[];
  updatedAt: number;
}

export const VAULT_KEY = 'vault';

export class WrongPassphraseError extends Error {
  override name = 'WrongPassphraseError';
}
export class VaultLockedError extends Error {
  override name = 'VaultLockedError';
}

function isFieldTypeKey(k: string): k is FieldType {
  return (FIELD_TYPES as readonly string[]).includes(k);
}

/** Fields the vault may hold. Never-fill types are refused. */
export const VAULT_FIELDS: FieldType[] = [
  'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'DOB', 'GENDER', 'ADDRESS_LINE', 'CITY',
  'STATE', 'PINCODE', 'COUNTRY', 'PAN', 'AADHAAR', 'BANK_ACCOUNT', 'IFSC', 'ORG', 'ROLE', 'URL',
];

export class Vault {
  private key: CryptoKey | null;
  private cache: Partial<Record<FieldType, string>> = {};

  private constructor(
    private store: KeyValueStore,
    private stored: StoredVault,
    key: CryptoKey,
  ) {
    this.key = key;
  }

  static async exists(store: KeyValueStore): Promise<boolean> {
    return Boolean(await store.get(VAULT_KEY));
  }

  static async create(
    store: KeyValueStore,
    passphrase: string,
    opts: { iterations?: number; uid?: string; now?: number } = {},
  ): Promise<{ vault: Vault; recoveryCode: string }> {
    if (passphrase.length < 10) throw new Error('passphrase too short');
    const iterations = opts.iterations ?? PBKDF2_ITERATIONS;
    const uid = opts.uid ?? 'local';
    const dataKeyRaw = newDataKeyBytes();
    const passSalt = randomBytes(SALT_BYTES);
    const recoverySalt = randomBytes(SALT_BYTES);
    const recoveryCode = newRecoveryCode();
    const passKey = await deriveKey(passphrase, passSalt, iterations);
    const recKey = await deriveKey(normaliseRecoveryCode(recoveryCode), recoverySalt, iterations);
    const stored: StoredVault = {
      version: 1,
      uid,
      iterations,
      passSalt: toB64(passSalt),
      recoverySalt: toB64(recoverySalt),
      wrappedByPass: await seal(passKey, dataKeyRaw, aadFor(uid, 'key:pass', 1)),
      wrappedByRecovery: await seal(recKey, dataKeyRaw, aadFor(uid, 'key:recovery', 1)),
      entries: {},
      updatedAt: opts.now ?? Date.now(),
    };
    const key = await importDataKey(dataKeyRaw);
    dataKeyRaw.fill(0);
    await store.set(VAULT_KEY, stored);
    return { vault: new Vault(store, stored, key), recoveryCode };
  }

  private static async load(store: KeyValueStore): Promise<StoredVault> {
    const s = (await store.get(VAULT_KEY)) as StoredVault | undefined;
    if (!s || s.version !== 1) throw new Error('no vault');
    return s;
  }

  private static async unwrapWith(store: KeyValueStore, secret: string, which: 'pass' | 'recovery'): Promise<Vault> {
    const s = await Vault.load(store);
    const salt = fromB64(which === 'pass' ? s.passSalt : s.recoverySalt);
    const k = await deriveKey(which === 'pass' ? secret : normaliseRecoveryCode(secret), salt, s.iterations);
    let raw: Uint8Array<ArrayBuffer>;
    try {
      raw = await open(k, which === 'pass' ? s.wrappedByPass : s.wrappedByRecovery, aadFor(s.uid, `key:${which}`, 1));
    } catch {
      throw new WrongPassphraseError(which === 'pass' ? 'wrong passphrase' : 'wrong recovery code');
    }
    const key = await importDataKey(raw);
    raw.fill(0);
    const v = new Vault(store, s, key);
    await v.decryptAll();
    return v;
  }

  static unlock(store: KeyValueStore, passphrase: string): Promise<Vault> {
    return Vault.unwrapWith(store, passphrase, 'pass');
  }

  static unlockWithRecovery(store: KeyValueStore, code: string): Promise<Vault> {
    return Vault.unwrapWith(store, code, 'recovery');
  }

  /**
   * Set a new passphrase (e.g. after recovery). The data key is non-extractable, so all
   * entries are re-encrypted under a fresh data key. Returns the new recovery code (show once).
   */
  async changePassphrase(passphrase: string): Promise<string> {
    if (passphrase.length < 10) throw new Error('passphrase too short');
    const entries = { ...this.cache };
    const blobs: Record<string, unknown> = {};
    for (const name of this.stored.blobs ?? []) blobs[name] = await this.openBlob(name);
    const recoveryCode = await this.rekey(passphrase);
    for (const [k, v] of Object.entries(entries)) if (v !== undefined) await this.set(k as FieldType, v);
    for (const [name, data] of Object.entries(blobs)) if (data !== null) await this.sealBlob(name, data);
    return recoveryCode;
  }

  // ---------- encrypted blobs (settings, tasks, audit log): same data key, own AAD

  /** Encrypt any JSON value under the vault key and store it. */
  async sealBlob(name: string, data: unknown): Promise<void> {
    const key = this.requireKey();
    if (!/^[a-z][a-z0-9_-]{0,40}$/.test(name)) throw new Error('bad blob name');
    const storeKey = `blob:${name}`;
    const prev = ((await this.store.get(storeKey)) as Sealed | undefined)?.v ?? 0;
    const sealed = await sealText(key, JSON.stringify(data), this.stored.uid, `blob:${name}`, prev + 1);
    await this.store.set(storeKey, sealed);
    const names = new Set(this.stored.blobs ?? []);
    if (!names.has(name)) {
      this.stored.blobs = [...names, name];
      await this.persist();
    }
  }

  /** Decrypt a stored blob; null if absent. Throws if tampered. */
  async openBlob<T = unknown>(name: string): Promise<T | null> {
    const key = this.requireKey();
    const sealed = (await this.store.get(`blob:${name}`)) as Sealed | undefined;
    if (!sealed) return null;
    return JSON.parse(await openText(key, sealed, this.stored.uid, `blob:${name}`)) as T;
  }

  private async rekey(passphrase: string): Promise<string> {
    const s = this.stored;
    const dataKeyRaw = newDataKeyBytes();
    const passSalt = randomBytes(SALT_BYTES);
    const recoverySalt = randomBytes(SALT_BYTES);
    const recoveryCode = newRecoveryCode();
    const passKey = await deriveKey(passphrase, passSalt, s.iterations);
    const recKey = await deriveKey(normaliseRecoveryCode(recoveryCode), recoverySalt, s.iterations);
    s.passSalt = toB64(passSalt);
    s.recoverySalt = toB64(recoverySalt);
    s.wrappedByPass = await seal(passKey, dataKeyRaw, aadFor(s.uid, 'key:pass', 1));
    s.wrappedByRecovery = await seal(recKey, dataKeyRaw, aadFor(s.uid, 'key:recovery', 1));
    s.entries = {};
    this.key = await importDataKey(dataKeyRaw);
    dataKeyRaw.fill(0);
    this.cache = {};
    await this.persist();
    return recoveryCode;
  }

  private async decryptAll(): Promise<void> {
    const key = this.requireKey();
    for (const [k, sealed] of Object.entries(this.stored.entries)) {
      if (!sealed || !isFieldTypeKey(k)) continue;
      this.cache[k] = await openText(key, sealed, this.stored.uid, k);
    }
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new VaultLockedError('vault locked');
    return this.key;
  }

  private async persist(): Promise<void> {
    this.stored.updatedAt = Date.now();
    await this.store.set(VAULT_KEY, this.stored);
  }

  get isLocked(): boolean {
    return this.key === null;
  }

  get(type: FieldType): string | undefined {
    this.requireKey();
    return this.cache[type];
  }

  entries(): Partial<Record<FieldType, string>> {
    this.requireKey();
    return { ...this.cache };
  }

  types(): FieldType[] {
    this.requireKey();
    return (Object.keys(this.cache) as FieldType[]).filter((k) => (this.cache[k] ?? '').length > 0);
  }

  async set(type: FieldType, value: string): Promise<void> {
    const key = this.requireKey();
    if (!VAULT_FIELDS.includes(type)) throw new Error(`vault does not store ${type}`);
    const v = value.trim();
    if (!v) return this.remove(type);
    const prev = this.stored.entries[type]?.v ?? 0;
    this.stored.entries[type] = await sealText(key, v, this.stored.uid, type, prev + 1);
    this.cache[type] = v;
    await this.persist();
  }

  async setMany(values: Partial<Record<FieldType, string>>): Promise<void> {
    for (const [k, v] of Object.entries(values)) if (isFieldTypeKey(k) && VAULT_FIELDS.includes(k) && typeof v === 'string') await this.set(k, v);
  }

  async remove(type: FieldType): Promise<void> {
    this.requireKey();
    delete this.stored.entries[type];
    delete this.cache[type];
    await this.persist();
  }

  /** Wipe keys and decrypted values from memory. */
  lock(): void {
    this.key = null;
    for (const k of Object.keys(this.cache) as FieldType[]) this.cache[k] = '';
    this.cache = {};
  }

  /** What is actually stored (ciphertext only). */
  storedSnapshot(): StoredVault {
    return structuredClone(this.stored);
  }
}

/** chrome.storage.local adapter. */
export function chromeStore(area: chrome.storage.StorageArea = chrome.storage.local): KeyValueStore {
  return {
    async get(k) {
      return (await area.get(k))[k];
    },
    async set(k, v) {
      await area.set({ [k]: v });
    },
    async remove(k) {
      await area.remove(k);
    },
  };
}
