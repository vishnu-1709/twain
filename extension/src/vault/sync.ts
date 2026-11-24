// End-to-end encrypted sync (F20): document format and conflict rule. Only ciphertext ever
// leaves the device. Live Firestore wiring needs keys + sign-in (setup C/D).
// TODO(setup): push/pull with firebase/firestore under users/{uid}/{collection}/{docId}
// once Google sign-in (chrome.identity + signInWithCredential) is configured.
import type { Sealed } from './crypto';
import type { StoredVault } from './vault';

export type SyncCollection = 'vault' | 'settings' | 'tasks' | 'audit';

/** Exactly the fields firestore.rules allows. */
export interface SyncDoc {
  ciphertext: string;
  iv: string;
  salt: string;
  v: number;
  updatedAt: number;
}

export function toSyncDoc(sealed: Sealed, salt: string, updatedAt: number): SyncDoc {
  return { ciphertext: sealed.ct, iv: sealed.iv, salt, v: sealed.v, updatedAt };
}

export function fromSyncDoc(doc: SyncDoc): { sealed: Sealed; salt: string; updatedAt: number } {
  return { sealed: { ct: doc.ciphertext, iv: doc.iv, v: doc.v }, salt: doc.salt, updatedAt: doc.updatedAt };
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Client-side mirror of the rules' shape checks. */
export function isValidSyncDoc(d: unknown): d is SyncDoc {
  if (!d || typeof d !== 'object') return false;
  const x = d as Record<string, unknown>;
  const keys = Object.keys(x).sort().join(',');
  return (
    keys === 'ciphertext,iv,salt,updatedAt,v' &&
    typeof x.ciphertext === 'string' && x.ciphertext.length > 0 && x.ciphertext.length <= 65536 && B64.test(x.ciphertext) &&
    typeof x.iv === 'string' && x.iv.length === 16 && B64.test(x.iv) &&
    typeof x.salt === 'string' && x.salt.length <= 32 && (x.salt === '' || B64.test(x.salt)) &&
    typeof x.v === 'number' && Number.isInteger(x.v) && x.v >= 1 &&
    typeof x.updatedAt === 'number'
  );
}

/** Last write wins: newer updatedAt, then higher version. Ties keep local. */
export function mergeLWW<T extends { updatedAt: number; v: number }>(local: T | null, remote: T | null): { winner: T | null; from: 'local' | 'remote' | 'none' } {
  if (!local && !remote) return { winner: null, from: 'none' };
  if (!remote) return { winner: local, from: 'local' };
  if (!local) return { winner: remote, from: 'remote' };
  if (remote.updatedAt > local.updatedAt) return { winner: remote, from: 'remote' };
  if (remote.updatedAt === local.updatedAt && remote.v > local.v) return { winner: remote, from: 'remote' };
  return { winner: local, from: 'local' };
}

/** The vault's wrapped keys and entries as sync documents (all ciphertext). */
export function vaultSyncDocs(stored: StoredVault): Record<string, SyncDoc> {
  const docs: Record<string, SyncDoc> = {
    'key-pass': toSyncDoc(stored.wrappedByPass, stored.passSalt, stored.updatedAt),
    'key-recovery': toSyncDoc(stored.wrappedByRecovery, stored.recoverySalt, stored.updatedAt),
  };
  for (const [k, sealed] of Object.entries(stored.entries)) if (sealed) docs[`entry-${k}`] = toSyncDoc(sealed, '', stored.updatedAt);
  return docs;
}
