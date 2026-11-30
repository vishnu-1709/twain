// App Check in the extension: the debug provider. A registered debug token
// (App Check > Apps > Manage debug tokens) is exchanged for an App Check token.
// reCAPTCHA cannot be used here: it loads remote script, which MV3 blocks. In debug mode the SDK
// never calls the provider, so a CustomProvider that refuses is safe (checked in SDK source).
import type { FirebaseApp } from 'firebase/app';

export async function initAppCheckFor(app: FirebaseApp, debugToken: string): Promise<boolean> {
  const { initializeAppCheck, CustomProvider, getToken } = await import('firebase/app-check');
  (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  const appCheck = initializeAppCheck(app, {
    provider: new CustomProvider({
      getToken: async () => {
        throw new Error('App Check debug token only');
      },
    }),
    isTokenAutoRefreshEnabled: true,
  });
  try {
    const token = await getToken(appCheck);
    console.info('[twain] App Check token OK', token.token.length > 0);
    return token.token.length > 0;
  } catch (e) {
    console.warn('[twain] App Check failed', e instanceof Error ? e.name : 'error');
    return false;
  }
}
