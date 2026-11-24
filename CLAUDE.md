# CLAUDE.md — Twain

Read this file fully before every task. The step-by-step plan is in `docs/BUILD_PLAN.md`.
Progress is tracked in `docs/PROGRESS.md`. API findings go in `docs/NOTES.md`.

## What Twain is
A Chrome extension (Manifest V3) that lets an AI agent work on private things — the open
email, documents/PDFs, and web forms — without leaking private data and without being
hijacked by hidden instructions in content.

Core design (a device/cloud split of the Dual-LLM / CaMeL pattern):
- **Planner** — Gemini in the cloud via Firebase AI Logic. Sees ONLY the user's request,
  placeholder tags (`<PAN_1>`), and typed field lists. Never sees raw page/email/doc text.
- **Reader** — Gemini Nano on-device via Firebase AI Logic. Reads raw content, returns
  strict JSON only. Has NO tools and cannot cause any action.
- **Runner** — local code. Validates the plan, enforces policy, swaps real values back in.
- **User** — always the final click. Twain never submits or sends anything by itself.

Tagline: "Device and cloud work together. Your secrets never meet the cloud."

## Golden rules (never break these)
1. Raw private values never go into any model call whose inference mode can reach the cloud
   (`PREFER_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD`). Those calls get redacted text only.
   One approved exception: comparison mode's naive agent may make one `ONLY_IN_CLOUD` call with
   the raw page and the demo persona, only on pages from `VITE_DEMO_SITE_ORIGIN`, only with a
   live backend, and never if the user's own (non-persona) vault values would be sent. Its
   actions are listed, never executed. Everywhere else it is simulated.
2. Only `ONLY_ON_DEVICE` calls may receive raw content. If Nano is unavailable, fall back to
   rules-only processing — never to the cloud with raw content.
3. The Reader has no tools. Its output is parsed with a zod schema; anything else is rejected.
4. The Planner never receives untrusted free text from pages, emails or documents. Only typed
   field lists (`f1: FULL_NAME`) and tags.
5. Every plan is validated against `PlanSchema` (zod). Unknown tools, unknown fields, or
   policy-violating data flows → reject the whole plan.
6. Nothing is ever auto-submitted or auto-sent. `fill_field` only writes values; the user submits.
7. Model output is inserted as text (`textContent` / input `.value`). Never `innerHTML`.
8. Placeholder maps live in memory for one task only, then are wiped.
9. Vault data is encrypted on-device (AES-GCM) before storage or sync. Keys live in memory only.
10. Never use real personal data anywhere (code, tests, demo, screenshots). Use the demo persona
    in `site/demo/persona.json`.

## Inference mode matrix (this is how we use hybrid inference — keep it exact)
| Job | Mode | Fallback | Input |
|---|---|---|---|
| Private-span detection (names, addresses) | `ONLY_ON_DEVICE` | rules only | raw |
| Fact/field value extraction | `ONLY_ON_DEVICE` | rules only, else ask user | raw |
| Form field typing (labels → types) | `ONLY_ON_DEVICE` | rules only (forms never send content to the cloud) | redacted labels |
| Planning | `PREFER_IN_CLOUD` | Nano plans offline (simple templates) | request + tags + typed fields (forms: request + typed fields only) |
| Drafting / summarising | `PREFER_IN_CLOUD` | Nano offline; strict preview + approval when no Nano | redacted text + tags |
| Form essays | `ONLY_ON_DEVICE` | rules only | essay question + vault tags |
Every response records where it ran (inference source) and the UI shows a badge.

## Repo structure
```
twain/
  CLAUDE.md
  docs/ BUILD_PLAN.md  PROGRESS.md  NOTES.md  THREAT_MODEL.md  EVAL.md
  spike/                 # M0 feasibility tests (throwaway)
  extension/
    manifest.config.ts
    src/
      background/        # service worker: message router, state
      sidepanel/         # Preact UI
        components/  screens/  styles/
      content/           # content scripts: gmail.ts, forms.ts, page.ts, pdf.ts, fill.ts
      core/              # app-level pure TS (audit, planTemplates, fieldTyper, ...)
      ai/                # model adapters behind one interface
        models.ts  reader.ts  planner.ts  drafter.ts  fakeModels.ts
      firebase/          # init.ts auth.ts appcheck.ts firestore.ts remoteConfig.ts
      vault/             # crypto.ts vault.ts sync.ts
      shared/            # messages.ts (typed messages), copy.ts (all UI strings)
    tests/               # vitest unit + integration
  packages/core/         # @twain/core: types, schemas, placeholders, redactor, vaultMatch,
                         #   detector, policy, runner (pure TS, Apache-2.0, open library)
  site/                  # Firebase Hosting: landing, demo pages, attack pages, privacy
  eval/                  # tasks.json attacks.json run.ts → docs/EVAL.md
  firebase/              # firebase.json firestore.rules remoteconfig.template.json
  .env.example
```

## Stack
TypeScript (strict), Vite + @crxjs/vite-plugin, Preact, zod, pdfjs-dist, Firebase JS SDK
(>= 12.5: AI Logic, Auth, Firestore, Remote Config, App Check), vitest, Playwright (e2e, mock mode).

## Commands
- `npm run dev` — extension dev build (load `extension/dist` unpacked)
- `npm run build` — production build + zip to `release/twain.zip`
- `npm test` — vitest (must pass before any milestone is marked done)
- `npm run e2e` — Playwright against `site/` in mock-model mode
- `npm run eval` — eval suite → `docs/EVAL.md`
- `npm run site:dev` / `npm run deploy` — local site / Firebase deploy

## How to work (Claude Code rules)
1. Work one milestone at a time from `docs/BUILD_PLAN.md`. Do not start the next one early.
2. Before using any Firebase AI Logic / Prompt API call, verify the exact API against the
   current docs and record what you found in `docs/NOTES.md`. Do not guess API names.
3. All model access goes through `ai/models.ts`. Tests use `fakeModels.ts` (deterministic).
4. `core/` stays pure: no DOM, no `chrome.*`, no network. That keeps it testable.
5. Every core module gets unit tests. Run `npm test` after each change.
6. At each milestone end: run tests, update `docs/PROGRESS.md` (done / known issues / next),
   then STOP and report to the human with the manual check list from the plan.
7. Do not refactor outside the milestone's scope. Do not add dependencies without a reason in NOTES.md.
8. If blocked on something only the human can do (console setup, keys, tokens), stop and ask.
9. All user-facing text lives in `shared/copy.ts` and follows the copy rules below.
10. Never commit `.env.local`, tokens, or any real personal data.

## Copy rules (UI text)
- Calm system-log tone. State facts. Short.
- Name the specific thing ("PAN, DOB filled locally"), not "your sensitive data".
- No exclamation marks, emoji, sparkles. Banned words: seamlessly, effortlessly, powerful,
  unlock, magic, revolutionize, oops.
- Examples: "Filled from your vault. Not sent anywhere." · "Hidden instruction found on this
  page. Ignored it." · "No internet. Doing what I can on this laptop." · "Draft ready. Check it
  before sending." · "Couldn't read this form. Try selecting it."

## Design brief ("declassified file")
- Off-white paper panel (#F4F1EA), ink black (#151515), one red (#B3261E) for attacks only,
  one green (#2E6B3A) for on-device/cleared only. Dark mode "night ops": #121212 + amber #E0A100.
- Fonts: a monospace for tags/logs (JetBrains Mono or IBM Plex Mono), one clean sans for UI (Inter).
- Signature motion: black redaction bar slides over a private value, then flips into its tag.
- Stamps: BLOCKED (red) and CLEARED (green), slightly rotated, rough ink edge (SVG).
- Task header "TASK #0042". Audit log styled as a dossier page. Leak counter as a seal.
- Avoid: purple/blue gradients, glassmorphism, sparkle icons, emoji badges, robot avatars.
- One primary action per screen. Every state designed (loading, empty, error, offline, no-Nano).
- Keyboard accessible, visible focus, WCAG AA contrast. Motion respects prefers-reduced-motion.
