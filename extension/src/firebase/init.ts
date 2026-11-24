// Firebase bootstrap. Stubbed behind env checks: with an empty .env.local nothing is loaded
// and the app runs local-only. Firebase modules are imported lazily so mock/local builds never
// touch the network.
import { isFirebaseConfigured, MOCK_MODE, readFirebaseEnv } from './config';

export type FirebaseStatus =
  | { state: 'mock' }
  | { state: 'not-configured' }
  | { state: 'ready'; uid: string; appCheck: boolean }
  | { state: 'error'; message: string };

let status: FirebaseStatus | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let appHandle: any = null;

export function getFirebaseApp(): unknown {
  return appHandle;
}

export async function initFirebase(): Promise<FirebaseStatus> {
  if (status) return status;
  if (MOCK_MODE) return (status = { state: 'mock' });
  const env = readFirebaseEnv();
  if (!isFirebaseConfigured(env)) return (status = { state: 'not-configured' });

  try {
    // TODO(setup): verify against current Firebase docs once keys exist (setup step C).
    const { initializeApp } = await import('firebase/app');
    appHandle = initializeApp({
      apiKey: env.apiKey,
      authDomain: env.authDomain,
      projectId: env.projectId,
      storageBucket: env.storageBucket,
      messagingSenderId: env.messagingSenderId,
      appId: env.appId,
    });
    const appCheck = await initAppCheck(env.appCheckDebugToken, env.recaptchaSiteKey);
    const { signInAnon } = await import('./auth');
    const uid = await signInAnon(appHandle);
    return (status = { state: 'ready', uid, appCheck });
  } catch (e) {
    return (status = { state: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

async function initAppCheck(debugToken: string, siteKey: string): Promise<boolean> {
  if (!debugToken && !siteKey) return false;
  const { initAppCheckFor } = await import('./appcheck');
  return initAppCheckFor(appHandle, debugToken, siteKey);
}

/** For tests. */
export function resetFirebaseStatus(): void {
  status = null;
  appHandle = null;
}
