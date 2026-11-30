// Firebase bootstrap. Stubbed behind env checks: with an empty .env.local nothing is loaded
// and the app runs local-only. Firebase modules are imported lazily so mock/local builds never
// touch the network.
import { isFirebaseConfigured, MOCK_MODE, readFirebaseEnv } from './config';

export type FirebaseStatus =
  | { state: 'mock' }
  | { state: 'not-configured' }
  | { state: 'ready'; uid: string | null; appCheck: boolean }
  | { state: 'error'; message: string };

let status: FirebaseStatus | null = null;
let pending: Promise<FirebaseStatus> | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let appHandle: any = null;

export function getFirebaseApp(): unknown {
  return appHandle;
}

/** Safe to call from several places at once; runs once. */
export function initFirebase(): Promise<FirebaseStatus> {
  pending ??= start();
  return pending;
}

async function start(): Promise<FirebaseStatus> {
  if (status) return status;
  if (MOCK_MODE) return (status = { state: 'mock' });
  const env = readFirebaseEnv();
  if (!isFirebaseConfigured(env)) return (status = { state: 'not-configured' });

  try {
    const { initializeApp } = await import('firebase/app');
    appHandle = initializeApp({
      apiKey: env.apiKey,
      authDomain: env.authDomain,
      projectId: env.projectId,
      storageBucket: env.storageBucket,
      messagingSenderId: env.messagingSenderId,
      appId: env.appId,
    });
    // App Check before any AI call. A failure is reported, not fatal: the call itself will say so.
    const appCheck = env.appCheckDebugToken ? await initAppCheck(env.appCheckDebugToken) : false;
    // AI Logic needs no sign-in. Anonymous auth is best effort.
    const { signInAnon } = await import('./auth');
    const uid = await signInAnon(appHandle).catch(() => null);
    return (status = { state: 'ready', uid, appCheck });
  } catch (e) {
    return (status = { state: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

async function initAppCheck(debugToken: string): Promise<boolean> {
  const { initAppCheckFor } = await import('./appcheck');
  return initAppCheckFor(appHandle, debugToken);
}

/** For tests. */
export function resetFirebaseStatus(): void {
  status = null;
  pending = null;
  appHandle = null;
}
