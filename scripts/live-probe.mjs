// Live check of Firebase AI Logic from Node: App Check debug token + one tiny cloud call per model.
// No personal data. Reads .env.local; prints statuses only, never keys or tokens.
// Run: node scripts/live-probe.mjs [model ...]
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/\s+#.*$/, '').trim()]),
);
globalThis.self ??= globalThis;
globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = env.VITE_APPCHECK_DEBUG_TOKEN;
const realLog = console.log;
console.log = (...a) => (String(a[0]).includes('debug token') ? undefined : realLog(...a));

const { initializeApp } = await import('firebase/app');
const { initializeAppCheck, CustomProvider, getToken } = await import('firebase/app-check');
const { getAI, getGenerativeModel, GoogleAIBackend } = await import('firebase/ai');

const app = initializeApp({ apiKey: env.VITE_FB_API_KEY, authDomain: env.VITE_FB_AUTH_DOMAIN, projectId: env.VITE_FB_PROJECT_ID, appId: env.VITE_FB_APP_ID });
const appCheck = initializeAppCheck(app, { provider: new CustomProvider({ getToken: async () => { throw new Error('debug token only'); } }), isTokenAutoRefreshEnabled: false });
try {
  const t = await getToken(appCheck);
  realLog('app check: ok, token length', t.token.length);
} catch (e) {
  realLog('app check: FAILED', String(e.message).slice(0, 300));
}
const ai = getAI(app, { backend: new GoogleAIBackend() });
for (const model of process.argv.slice(2).length ? process.argv.slice(2) : ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
  const t0 = Date.now();
  try {
    const m = getGenerativeModel(ai, { model, generationConfig: { responseMimeType: 'application/json' } });
    const r = await m.generateContent('Return {"ok": true} as JSON.');
    realLog(model, 'ok', Date.now() - t0, 'ms', r.response.text().slice(0, 60), 'source', r.response.inferenceSource);
  } catch (e) {
    realLog(model, 'FAILED', Date.now() - t0, 'ms', e.code, e.customErrorData?.status, String(e.message).replace(/https?:\/\/\S+/g, '<url>').slice(0, 260));
  }
}
process.exit(0);
