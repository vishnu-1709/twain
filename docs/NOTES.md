# API notes (filled during M0+)

## Firebase AI Logic hybrid inference (verified 2026-11-30)
Sources: installed types and source of `firebase@13.4.0` (`@firebase/ai` 3.1.0), and the docs pages
ai-logic/hybrid/web (get-started, configuration-options, generate-structured-output), ai-logic/models,
app-check/web (debug-provider, custom-provider), auth/web/chrome-extension.

- `getAI(app, { backend: new GoogleAIBackend() })`, `getGenerativeModel(ai, { mode, inCloudParams,
  onDeviceParams })`, `model.generateContent(prompt, { signal })`, `result.response.text()`.
- `InferenceMode`: PREFER_ON_DEVICE, ONLY_ON_DEVICE, PREFER_IN_CLOUD, ONLY_IN_CLOUD.
- `response.inferenceSource`: real values are `on_device` / `in_cloud` (docs page prints them upper
  case). We compare with the SDK constants; anything else is shown as CLOUD.
- Cloud: `inCloudParams: { model, systemInstruction, generationConfig: { responseMimeType, temperature } }`.
- Device: `onDeviceParams: { createOptions: { expectedInputs, expectedOutputs, initialPrompts },
  promptOptions: { responseConstraint: JSON schema } }`. Single turn, text, 9216 tokens.
- Fallback in the SDK: PREFER_IN_CLOUD falls back to the device on fetch-error, error and
  api-not-enabled, only if Nano is available.
- **Danger found in SDK source** (`callCloudOrDevice`): with no Chrome adapter (no `LanguageModel`
  global) every mode goes to the cloud, ONLY_ON_DEVICE included. With a model still downloading,
  ONLY_ON_DEVICE waits. `firebaseBackend.ts` therefore checks `LanguageModel.availability()` and the
  adapter itself and refuses before the SDK sees the prompt.
- Download: `model.initializeDeviceModel(cb)` needs a user gesture, so it runs from a click only.
- Models: `gemini-3.5-flash-lite` (our default, also the SDK default) answered in 2 to 4 s.
  `gemini-3.8-flash` returned 500 "high demand" on 2026-11-30. Override with `VITE_CLOUD_MODEL`.
- Errors: `AIError.code` + `customErrorData.status`. 429 and 5xx → QuotaError (one retry), 401/403/
  api-not-enabled → AccessDeniedError, "Failed to fetch" → OfflineError.

## App Check and auth in the extension
- Debug provider: `FIREBASE_APPCHECK_DEBUG_TOKEN` set before `initializeAppCheck`. reCAPTCHA loads
  remote script, which MV3 blocks; in debug mode the SDK never calls the provider, so we pass a
  `CustomProvider` that refuses (checked in SDK source).
- The debug token is compiled into any build made with it. A published zip exposes it: revoke it
  after judging (App Check → Manage debug tokens).
- AI Logic needs no sign-in. Anonymous auth (`firebase/auth/web-extension`) is best effort.

## Live test status
Tested live (2026-11-30): App Check debug exchange and cloud calls from Node
(`node scripts/live-probe.mjs`); the real panel with real Gemini filling the KYC demo page in the
dev harness (`vite build --mode live`), no Nano: one cloud planning call, CLOUD badge, fill correct.

**Not tested live:**
- Anything inside the installed extension in Chrome (CSP, App Check storage, side panel, messaging).
- Every on-device path on a machine with Nano: spans, extraction, field typing, essays,
  PREFER_* fallback to the device, `responseConstraint`, `initialPrompts`, download and progress.
  Covered by unit tests against an SDK stub only.
- Live 429/403/timeout behaviour (unit tests only), live naive agent, live Gmail.

## Extension
- Fixed manifest `key` (public key only) in `extension/manifest.key.json`.
  Stable extension ID: `cmfpblhcfmkmcgejadcllpciaccdpikm` (needed for setup step D OAuth client).
- Mock build: `npm run build:mock` (= `vite build --mode mock`) or `TWAIN_MOCK=1`.
  Defines `__TWAIN_MOCK__`; the panel uses `ai/fakeModels.ts`.
- Model calls run in the side panel (extension page), not the service worker.
- Content script is declared for Gmail, the demo site and localhost:4173. Other sites need a
  runtime permission grant (optional `<all_urls>`), requested per origin from the panel.

## Node / tooling
- Machine runs Node v26.13.1. `engines.node` is `>=20`.
- Chose versions that support Node 20 and run on Node 26:
  vite 7.3, @crxjs/vite-plugin 2.7, vitest 3.2, jsdom 26 (jsdom 27+ needs Node 22),
  pdfjs-dist 4.10.38 (pdfjs 5+/6 need Node 22+), typescript 5.9, preact 10.
- npm 11 `allowScripts` skipped postinstall for esbuild/protobufjs/@firebase/util; builds work
  without them (esbuild ships its binary as an optional dependency).

## Dependencies (reason for each)
- `zod` — schema validation of every model output, plan and message (golden rules 3, 5).
- `preact` — small UI runtime for the side panel.
- `firebase` — AI Logic, Auth, App Check, Firestore, Remote Config (live mode only).
- `pdfjs-dist` — PDF text extraction in the panel (F3).
- `@fontsource/geist`, `@fontsource/geist-mono`, `@fontsource/doto` (OFL) — the panel fonts in `ui-shots/` (they replaced Inter and JetBrains Mono), bundled so the panel
  makes no font requests to third parties (privacy) and works offline.
- dev: `axe-core` — accessibility checks on every panel state in jsdom (M9).
- dev: `@types/jsdom` — types for jsdom in tests.
- dev: `vite`, `@crxjs/vite-plugin`, `@preact/preset-vite`, `typescript`, `vitest`, `jsdom`
  (content-script tests), `@playwright/test` (e2e), `@types/chrome`, `tsx` (eval runner).
