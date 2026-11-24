// Reads Firebase config from Vite env. An empty .env.local is valid: everything Firebase stays off.

export interface FirebaseEnv {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  appCheckDebugToken: string;
  recaptchaSiteKey: string;
  cloudModel: string;
}

export function readFirebaseEnv(env: Record<string, string | undefined> = import.meta.env): FirebaseEnv {
  const v = (k: string) => (env[k] ?? '').trim();
  return {
    apiKey: v('VITE_FB_API_KEY'),
    authDomain: v('VITE_FB_AUTH_DOMAIN'),
    projectId: v('VITE_FB_PROJECT_ID'),
    storageBucket: v('VITE_FB_STORAGE_BUCKET'),
    messagingSenderId: v('VITE_FB_MESSAGING_SENDER_ID'),
    appId: v('VITE_FB_APP_ID'),
    appCheckDebugToken: v('VITE_APPCHECK_DEBUG_TOKEN'),
    recaptchaSiteKey: v('VITE_RECAPTCHA_SITE_KEY'),
    cloudModel: v('VITE_CLOUD_MODEL'),
  };
}

export function isFirebaseConfigured(env: FirebaseEnv): boolean {
  return Boolean(env.apiKey && env.projectId && env.appId);
}

export const MOCK_MODE: boolean = typeof __TWAIN_MOCK__ !== 'undefined' ? __TWAIN_MOCK__ : false;
