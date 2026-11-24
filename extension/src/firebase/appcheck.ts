// App Check. In the extension there is no reCAPTCHA; we use the App Check debug token
// (documented for judges). The hosted site uses reCAPTCHA v3.
// TODO(setup): verify provider + debug-token wiring against current docs once keys exist.
import type { FirebaseApp } from 'firebase/app';

export async function initAppCheckFor(app: FirebaseApp, debugToken: string, siteKey: string): Promise<boolean> {
  const { initializeAppCheck, ReCaptchaV3Provider, getToken } = await import('firebase/app-check');
  if (debugToken) {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  }
  const appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(siteKey || 'debug-only'),
    isTokenAutoRefreshEnabled: true,
  });
  const token = await getToken(appCheck, false);
  console.info('[twain] App Check token OK', token.token.length > 0);
  return token.token.length > 0;
}
