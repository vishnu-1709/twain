// Anonymous auth by default ("Try without account"). Google sign-in for sync is a later
// setup step (D) and is not wired yet.
// TODO(setup): Google sign-in via chrome.identity + signInWithCredential (needs OAuth client ID).
import type { FirebaseApp } from 'firebase/app';

export async function signInAnon(app: FirebaseApp): Promise<string> {
  // MV3 extensions must use the web-extension auth entry point (no remote code).
  const { getAuth, signInAnonymously } = await import('firebase/auth/web-extension');
  const auth = getAuth(app);
  const cred = await signInAnonymously(auth);
  console.info('[twain] anonymous uid', cred.user.uid);
  return cred.user.uid;
}
