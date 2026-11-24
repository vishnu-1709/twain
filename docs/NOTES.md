# API notes (filled during M0+)

M0 (live feasibility spike) has not run yet: no Firebase keys and no Gemini Nano on this
machine. Everything below marked **unverified** must be checked against current docs in M0 /
live M3 before real model calls are wired. Do not treat unverified names as facts.

## Firebase AI Logic hybrid inference — unverified, TODO(setup)
- Package entry point present in `firebase@13.4.0`: `firebase/ai` (checked in node_modules).
- Expected shape (to verify in M0): `getAI(app, { backend })`, `getGenerativeModel(ai, { mode })`
  with `InferenceMode.ONLY_ON_DEVICE | PREFER_ON_DEVICE | PREFER_IN_CLOUD | ONLY_IN_CLOUD`.
- Inference-source field on responses: unknown until M0. `ai/models.ts` records our own
  `source` from the backend adapter; the live adapter must map the SDK field to it.
- Structured output on-device: unknown until M0. Our Reader always parses with zod and retries once.
- Live adapter is a stub: `extension/src/ai/firebaseBackend.ts` (throws `NotConfiguredError`).

## Firebase core (used only when `.env.local` has keys)
- Auth in MV3 extensions uses `firebase/auth/web-extension` (entry point present in 13.4.0).
- App Check in the extension: debug token via `self.FIREBASE_APPCHECK_DEBUG_TOKEN` before
  `initializeAppCheck`. Hosted site: reCAPTCHA v3. Unverified, TODO(setup).
- All Firebase modules are imported lazily from `firebase/init.ts`; with an empty `.env.local`
  nothing Firebase is loaded and the panel shows "Cloud not set up. Working on this laptop only."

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
- `@fontsource/inter`, `@fontsource/jetbrains-mono` — the design brief fonts, bundled so the panel
  makes no font requests to third parties (privacy) and works offline.
- dev: `axe-core` — accessibility checks on every panel state in jsdom (M9).
- dev: `@types/jsdom` — types for jsdom in tests.
- dev: `vite`, `@crxjs/vite-plugin`, `@preact/preset-vite`, `typescript`, `vitest`, `jsdom`
  (content-script tests), `@playwright/test` (e2e), `@types/chrome`, `tsx` (eval runner).
