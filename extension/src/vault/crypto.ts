// Vault crypto (golden rule 9): PBKDF2-SHA256 (600,000 iterations, 16-byte salt) -> AES-GCM-256.
// Random 12-byte IV per record. AAD = `uid|entryId|v` so records can't be swapped or replayed.
// Keys live in memory only (non-extractable CryptoKey objects).

export const PBKDF2_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

const enc = new TextEncoder();
const dec = new TextDecoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto not available');
  return s;
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(n));
  globalThis.crypto.getRandomValues(b);
  return b;
}

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function aadFor(uid: string, entryId: string, v: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(enc.encode(`${uid}|${entryId}|${v}`));
}

/** Derive an AES-GCM key from a passphrase. Non-extractable. */
export async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new Uint8Array(enc.encode(passphrase.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export interface Sealed {
  iv: string;
  ct: string;
  v: number;
}

export async function seal(key: CryptoKey, plaintext: Uint8Array<ArrayBuffer>, aad: Uint8Array<ArrayBuffer>, v = 1): Promise<Sealed> {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, plaintext));
  return { iv: toB64(iv), ct: toB64(ct), v };
}

export async function open(key: CryptoKey, sealed: Sealed, aad: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv), additionalData: aad, tagLength: 128 }, key, fromB64(sealed.ct));
  return new Uint8Array(pt);
}

export async function sealText(key: CryptoKey, text: string, uid: string, entryId: string, v = 1): Promise<Sealed> {
  return seal(key, new Uint8Array(enc.encode(text)), aadFor(uid, entryId, v), v);
}

export async function openText(key: CryptoKey, sealed: Sealed, uid: string, entryId: string): Promise<string> {
  return dec.decode(await open(key, sealed, aadFor(uid, entryId, sealed.v)));
}

/** A fresh random data key (raw bytes, wrapped before storage). */
export function newDataKeyBytes(): Uint8Array<ArrayBuffer> {
  return randomBytes(32);
}

export async function importDataKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// ---------- recovery code: 25 random characters from a 32-letter alphabet (~125 bits)

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRecoveryCode(): string {
  const bytes = randomBytes(25);
  const chars = [...bytes].map((b) => ALPHABET[b % 32]).join('');
  return chars.match(/.{5}/g)!.join('-');
}

export function normaliseRecoveryCode(code: string): string {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
  return (c.match(/.{1,5}/g) ?? []).join('-');
}

// ---------- passphrase strength hint (not a gate beyond the minimum length)

export function passphraseStrength(p: string): 'weak' | 'fair' | 'strong' {
  if (p.length < 10) return 'weak';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const words = p.trim().split(/\s+/).length;
  if (p.length >= 16 && (classes >= 3 || words >= 4)) return 'strong';
  if (p.length >= 12 || classes >= 3) return 'fair';
  return 'weak';
}
