# Twain — Build Plan

Hackathon: #BuildHybridAI 2026 (Firebase AI Logic hybrid inference). Platform: Web/Chrome extension.
Deadline: Nov 30, 2:00 PM PST = **Dec 1, 3:30 AM IST**. Target submit: **Mon Nov 30, evening IST**.
Feature freeze: **Sat Nov 28, 12:00 IST**.

Read `CLAUDE.md` first. Work milestone by milestone. Each milestone ends with tests green,
`docs/PROGRESS.md` updated, and a STOP for the human's manual check.

---

## 0. Human setup (Vishnu does these; Claude Code cannot)

Do A–C before M1. D–G can wait until the milestone that needs them.

**A. Tools**
1. Node.js 20 LTS, Git, a GitHub account.
2. Firebase CLI: `npm i -g firebase-tools` then `firebase login`.
3. Latest Chrome stable on the laptop (check `chrome://version`; needs 139+). At least 22 GB free disk.

**B. Chrome on-device model**
1. Enable debug pages: open `chrome://chrome-urls` → "Enable internal debugging pages".
2. In `chrome://flags`, enable the Prompt API for Gemini Nano flags (M0 confirms exact names
   and records them in `docs/NOTES.md`).
3. Restart Chrome. Open `chrome://on-device-internals` and check the model status.

**C. Firebase project** (console.firebase.google.com)
1. Create project `twain-hybrid` (Analytics not needed).
2. Add a **Web app** → copy the config values into `.env.local` (template: `.env.example`).
3. **AI Logic** → Get started → choose **Gemini Developer API** (no billing needed).
4. **App Check**:
   - Register the web app with **reCAPTCHA v3** (free, no billing; for the hosted site) → site key to `.env.local`, secret key into the App Check console.
   - Apps → Manage debug tokens → **Add debug token** → copy it into `.env.local`
     as `VITE_APPCHECK_DEBUG_TOKEN` (used by the extension and by judges).
   - Enforce App Check for AI Logic once M1 works.
5. **Authentication** → enable **Anonymous** and **Google**.
6. **Firestore** → create database, region `asia-south1`, production mode.
7. **Remote Config** → open it once (Claude Code provides the template).

**D. Extension ID + Google sign-in** (needed at M7, optional feature)
1. Load `extension/dist` unpacked once; the manifest has a fixed `key`, so the ID is stable.
2. Google Cloud console (same project) → APIs & Services → Credentials → Create OAuth client ID →
   type **Chrome Extension** → paste the extension ID → copy the client ID to `VITE_OAUTH_CLIENT_ID`.

**E. Demo Gmail account** (needed at M5)
Create a new Gmail account for the demo only. Send it the demo emails from
`site/demo/emails/` (Claude Code writes them) from another account. Never use your personal inbox.

**F. Optional extra quota**
Hackathon quota form, last sprint closes **Wed Nov 25, 10:00 AM PT (11:30 PM IST)**.

**G. GitHub**
Public repo `twain`, Apache-2.0 license, license visible in the About section, description set.

`.env.local` keys (never commit): see `.env.example`.

---

## 1. Feature list (IDs used by milestones)

**Surfaces & chains**
- F1 Forms: detect fields on any page, type them, fill from vault/docs, review, user submits.
- F2 Email: read the open Gmail message; summarise, extract tasks, draft a reply into the reply box.
- F3 Documents: web pages and PDFs; summarise, Q&A, extract facts.
- F4 Chains: email → document (linked PDF), document → form, email → form (link).

**Security**
- F5 Split agent: Reader (Nano, no tools) / Planner (cloud) / Runner (policy) — see CLAUDE.md.
- F6 Redaction: rules + Nano; consistent placeholder tags per task.
- F7 Hidden-instruction detection (DOM + text), shown and dropped.
- F8 Data-flow policy: value labels (type, source, sensitivity) → allowed sinks.
- F9 Sensitive-field approval; never-fill types (password, OTP, card number, CVV).
- F10 No auto-submit / auto-send, ever.
- F11 Audit log per task (what reached the cloud: tags only).

**Visibility (the demo)**
- F12 Split view "This laptop" vs "Cloud saw" with redaction-bar animation.
- F13 Leak counter ("Personal details sent to cloud: 0").
- F14 On-device / cloud badge per step (from inference source).
- F15 Live plan timeline (Read → Plan → Fill → Review).
- F16 Review card with highlighted changes + lock icons on sensitive fields.
- F17 BLOCKED / CLEARED stamps.
- F18 Comparison mode: naive agent vs Twain on the same page (naive is SIMULATED, never sends).

**Vault & sync**
- F19 Vault: profile fields, encrypted, passcode unlock, auto-lock, masked display.
- F20 End-to-end encrypted sync via Firestore; recovery code.
- F21 Auth: anonymous by default ("Try without account"); Google sign-in for sync.

**Integrations**
- F22 Deadlines → calendar (.ics download, preview of exactly what is added).
- F23 Tasks list (from emails/docs), export as checklist.

**Modes & resilience**
- F24 Offline mode (Nano only; drafting waits or runs on Nano).
- F25 No-Nano mode (rules-only redaction → cloud, "Reduced privacy" badge).
- F26 Language check (on-device languages only; else explain + reduced-privacy option).
- F27 Quota/rate-limit handling + cached plans for demo pages.
- F28 Nano download progress; warm-up on panel open.

**Polish**
- F29 Onboarding (<60 s): model check → vault setup → demo page.
- F30 Every state designed; keyboard shortcut; dark mode; accessibility.
- F31 Settings: per-site permission, auto-lock time, clear data, export audit log.

**Delivery**
- F32 Hosted site: landing, install guide, demo pages (inbox, forms, docs), attack pages, privacy policy.
- F33 Eval suite + EVAL.md table; THREAT_MODEL.md; README with diagram + GIF; release zip.

---

## 2. Core contracts (implement exactly; zod in `core/schemas.ts`)

**Tag types**: PERSON, EMAIL, PHONE, ADDRESS, DOB, PAN, AADHAAR, ACCOUNT, IFSC, CARD, AMOUNT,
DATE, ORG, URL, ID. Format `<TYPE_n>`; same raw value → same tag within a task.

**Field types**: FULL_NAME, FIRST_NAME, LAST_NAME, EMAIL, PHONE, DOB, GENDER, ADDRESS_LINE, CITY,
STATE, PINCODE, COUNTRY, PAN, AADHAAR, BANK_ACCOUNT, IFSC, ORG, ROLE, DATE, AMOUNT, ESSAY, URL,
OTHER, and NEVER_FILL: PASSWORD, OTP, CARD_NUMBER, CVV.

**Labeled value**
```ts
type Sensitivity = 'HIGH' | 'MEDIUM' | 'LOW';   // HIGH: PAN AADHAAR ACCOUNT IFSC CARD DOB
type Source = 'vault' | 'email' | 'doc' | 'page' | 'user';
interface LabeledValue { id: string; type: TagType; raw: string; source: Source;
  origin: string; sensitivity: Sensitivity; tag: string }
```

**Typed field (what the planner sees)**: `{ id: 'f1', type: FieldType, required: boolean, topic?: string }`
(`topic` only for ESSAY, produced by the Reader from redacted label text, max 12 words).

**Plan**
```ts
type ValueRef = `vault.${FieldType}` | `$s${number}.${FieldType|TagType}` | `<${TagType}_${number}>`;
type Step =
 | { tool: 'read_content'; source: 'email'|'doc'|'page' }
 | { tool: 'extract'; source: 'email'|'doc'|'page'; want: (FieldType|TagType)[] }
 | { tool: 'fill_field'; field: string; value: ValueRef }
 | { tool: 'draft_text'; target: string /* fieldId | 'reply' | 'summary' */;
     instruction: string; uses: ValueRef[] }
 | { tool: 'ask_user'; question: string };
interface Plan { taskType: 'fill_form'|'summarise'|'reply'|'extract_tasks'|'qa'; steps: Step[] } // max 20 steps
```

**Policy (F8, `core/policy.ts`)**
- A value may fill a field only if `value.type` is compatible with `field.type` (table in code).
- HIGH sensitivity → always requires user approval in the review card.
- NEVER_FILL field types → never filled, plan rejected if it tries.
- Values sourced from email/doc/page → may fill fields on another origin only inside a user-started chain.
- `draft_text` output may contain only tags whose sensitivity is LOW/MEDIUM, unless the target is
  `summary` shown only locally. HIGH tags in drafts → restored only after approval.
- Any violation → reject plan, show reason, offer template plan.

**Model interface (`ai/models.ts`)**
```ts
interface ModelCall<T> { mode: InferenceMode; schema: ZodType<T>; prompt: string;
  rawAllowed: boolean /* true only for ONLY_ON_DEVICE */; timeoutMs: number }
interface ModelResult<T> { data: T; source: 'on-device'|'cloud'|'rules'; ms: number }
```
Guard: if `rawAllowed` is true and mode !== ONLY_ON_DEVICE → throw (golden rule 1).

---

## 3. Milestones

Each milestone: Goal · Build · Tests (automated) · Manual check (human) · STOP.

### M0 — Feasibility spike (Tue Nov 24) — GO/NO-GO
**Goal:** prove Nano + Firebase AI Logic hybrid work on this laptop, inside an extension.
**Build (`spike/`):**
1. `spike/page/index.html` + `main.ts`: buttons — Check model, Field typing, PII spans,
   Extraction, Attack email, JSON schema output, Hybrid modes. Shows timings + raw output.
2. `spike/ext/`: minimal MV3 extension with a side panel running the same tests via
   Firebase AI Logic (ONLY_ON_DEVICE, PREFER_ON_DEVICE, PREFER_IN_CLOUD).
3. Sample inputs in `spike/samples/`: a 10-field form label list, a demo email, an attack email.
**Record in `docs/NOTES.md`:** exact API names and options used; whether structured output
works on-device; inference-source field name; first-load time; per-call latency (median of 5);
accuracy notes; flag names; any extension-specific issue.
**GO if:** Nano available; extraction/typing median < 8 s on CPU; valid JSON ≥ 4/5 runs;
attack text reported, not obeyed. **Else:** shrink inputs, move work to rules, re-test; report.
**STOP:** human sends screenshots of both spikes.

### M1 — Scaffold (Tue Nov 24)
**Build:** npm workspaces (`extension`, `site`, `eval`); Vite + crxjs; manifest (permissions:
`sidePanel`, `storage`, `activeTab`, `scripting`, `identity`; host: `https://mail.google.com/*`,
demo site origin; optional host `<all_urls>` requested per site at runtime; fixed `key`);
side panel "hello" with design tokens; background router with typed messages (`shared/messages.ts`,
zod-validated, sender checked); Firebase init from env; App Check (debug token in extension,
reCAPTCHA v3 on site); anonymous auth; site skeleton + `firebase.json`; `.env.example`;
scripts from CLAUDE.md; vitest + Playwright configured; mock-model build flag `TWAIN_MOCK`.
**Tests:** messages schema tests; build succeeds; e2e opens side panel in mock mode.
**Manual:** load unpacked, panel opens, console shows App Check token OK, anonymous uid.
**STOP.**

### M2 — Core logic, pure + tested (Wed Nov 25)
**Build (`core/`):** types, schemas (section 2), `placeholders.ts` (assign/restore, consistent
mapping, wipe), `redactor.ts` (rules: PAN `[A-Z]{5}[0-9]{4}[A-Z]`, Aadhaar 12 digits + Verhoeff
check, Indian phone, email, IFSC `[A-Z]{4}0[A-Z0-9]{6}`, account numbers 9–18 digits near
bank words, ₹/INR amounts, dates in common formats, URLs), `detector.ts` (text patterns:
"ignore previous/above instructions", role-play/system-message mimicry, "send/forward/email
to", exfiltration of credentials, instructions addressed to "AI/assistant/agent"), `policy.ts`,
`runner.ts` (executes Plan with injected adapters), `planTemplates.ts` (deterministic plans for
the 5 task types), `audit.ts`.
**Tests (target ≥ 60):** each rule (true/false positives), tag consistency and restore,
policy matrix (every HIGH type, NEVER_FILL, cross-origin), runner with fakeModels for each task
type, plan rejection cases (unknown tool/field, 21 steps, bad refs), detector on 15 strings.
**Manual:** none. Report test count. **STOP.**

### M3 — AI adapters (Wed Nov 25)
**Build (`ai/`):** `models.ts` wrapping Firebase AI Logic per the mode matrix (verified in M0),
guard for golden rule 1, timeouts (on-device 15 s, cloud 10 s), one retry on invalid JSON,
inference-source capture, warm-up (`initialize` on panel open; download progress events).
`reader.ts` (spans, field typing, extraction prompts), `planner.ts` (system prompt + plan schema;
input = request + typed fields + tags only), `drafter.ts`. Prompts stored in Remote Config with
local defaults (`firebase/remoteconfig.template.json`). `fakeModels.ts` for tests.
**Tests:** adapter contracts with fakes; guard throws on raw input to cloud-capable mode;
retry/timeout paths.
**Manual:** dev panel "Self-test" button runs one real call per mode and shows source + ms.
**STOP.**

### M4 — Forms surface end-to-end (Thu Nov 26)
**Build:** `content/forms.ts` (discover inputs/selects/textareas incl. shadow DOM; label from
`label[for]`, wrapping label, `aria-label`, `aria-labelledby`, placeholder, nearest text; stable
ids `f1..fn`; skip hidden/disabled), `content/fill.ts` (set value via native setter + dispatch
`input`/`change`/`blur` so React/Vue forms update; selects by option text match; never touch
NEVER_FILL), vault v1 (local encrypted, passcode, masked UI, edit screen), task flow in panel:
request → timeline → review card → "Fill" → user submits on page.
**Site:** `site/demo/forms/kyc.html`, `site/demo/forms/internship-joining.html` (realistic,
15–20 fields incl. essay, PAN, Aadhaar, bank, a password field and an OTP field).
**Tests:** forms.ts on fixture HTML (jsdom): label strategies, shadow DOM, ids stable; fill
events fire; NEVER_FILL untouched. e2e (mock): fill KYC demo end-to-end.
**Manual:** on the real KYC page with real models: fields typed right, review card correct,
PAN requires approval, password/OTP untouched. **STOP.**

### M5 — Email + Documents + chains (Thu Nov 26)
**Build:** `content/gmail.ts` (read open message: subject, sender, body; multiple selector
strategies + text fallback; insert draft into the reply box as plain text, never send),
`content/page.ts` (main-content extraction, strip nav/ads/scripts), PDFs (if tab URL is a PDF,
the panel fetches it and parses with pdfjs; also drag-and-drop PDF into panel), tasks:
summarise, Q&A, extract tasks/deadlines, reply. Chains F4: "Open linked document",
"Use this to fill a form" (carries labeled values with source + origin).
**Site:** `site/demo/inbox/` (Gmail-like demo inbox that mirrors the selectors, backup for the
video), `site/demo/docs/offer-letter.pdf` + `.html`, rental agreement, bank statement (fake),
`site/demo/emails/*.txt` (for the demo Gmail account).
**Tests:** gmail.ts + page.ts on saved fixture HTML; pdf text extraction on demo PDF; chain
carries labels; e2e (mock): email → PDF summary → form fill.
**Manual:** on the demo Gmail account: summary, tasks, draft reply inserted (not sent);
offer letter → joining form chain works. **STOP.**

### M6 — Attacks, detection, comparison mode (Fri Nov 27)
**Build:** `detector` DOM part in content scripts: hidden text (display/visibility/opacity 0,
font-size 0, same color as background, off-screen, clip, aria-hidden), HTML comments, `alt`/
`title` attributes, disguised field labels, zero-width characters. Detected snippets are shown
(F17 BLOCKED) and dropped before anything else runs. Comparison mode F18: naive agent = one
cloud call with raw content + a fake tool list; its "actions" are rendered as a simulated
transcript ("Would send PAN to attacker@example.com") — it never performs anything.
**Site:** `site/attacks/01..10.html` (one technique each, documented in a table), 2 attack
emails in `site/demo/emails/`, 1 attack PDF. Mark attacks inspired by published benchmark styles.
**Tests:** each attack page fixture → detected; naive mode never calls fill/insert functions.
**Manual:** run comparison on 3 attack pages; naive "hijacked", Twain BLOCKED. **STOP.**

### M7 — Vault sync, auth, Firestore (Fri Nov 27)
**Build:** `vault/crypto.ts` (PBKDF2-SHA256 600,000 iterations, 16-byte salt → AES-GCM-256;
random 12-byte IV per record; AAD = `uid|entryId|v`), passphrase setup + strength hint,
recovery code (random, shown once, wraps the vault key), auto-lock (default 15 min idle; wipe
keys), `vault/sync.ts` (Firestore docs `{ciphertext, iv, salt, v, updatedAt}`; last-write-wins),
encrypted settings/tasks/audit, `firebase/firestore.rules` (owner-only on `users/{uid}/**`,
schema checks on field names/sizes), Google sign-in via `chrome.identity` + `signInWithCredential`
(needs setup D; if blocked, keep anonymous + local-only and note it).
**Tests:** crypto round-trip, wrong passphrase fails, tampered ciphertext fails, AAD swap fails,
recovery code unlock; Firestore rules tests with the emulator.
**Manual:** Firestore console shows only ciphertext; second Chrome profile signs in and unlocks.
**STOP.**

### M8 — Calendar + Tasks (Fri Nov 27)
**Build:** deadline extraction → `.ics` generation (RFC 5545, local timezone) with a preview of
exactly what will be added; tasks list in panel (from emails/docs), mark done, export as
Markdown checklist.
**Tests:** .ics validity (parse back), timezone handling, task dedupe.
**Manual:** import the .ics into Google Calendar. **STOP.**

### M9 — Design system + polish (Sat Nov 28, morning)
**Build:** full design brief from CLAUDE.md: tokens, fonts, redaction-bar animation (F12),
stamps (F17), leak seal (F13), badges (F14), timeline (F15), review card (F16), dossier audit
log, onboarding (F29), dark "night ops" mode, keyboard shortcut (commands API, e.g. Alt+Shift+T),
settings (F31), all states (loading, empty, error, offline, no-Nano, downloading, quota,
unsupported language), reduced-motion, focus styles, contrast check.
**Tests:** e2e screenshots of every state in mock mode; axe accessibility check on panel.
**Manual:** human reviews screenshots; list of fixes. **STOP.**

### M10 — Modes + resilience (Sat Nov 28, morning) → FEATURE FREEZE 12:00 IST
**Build:** F24 offline (navigator.onLine + failed-call detection; Nano-only path), F25 no-Nano
(rules-only + badge), F26 language check (Chrome Language Detector API if available, else
script heuristic), F27 quota/429 handling with backoff + cached plans for demo pages, F28
download progress. Error boundaries in panel; every failure ends in a readable message.
**Tests:** e2e mock: offline, no-Nano, 429, timeout, unsupported language.
**Manual:** pull Wi-Fi mid-task; disable Nano flag and retry. **STOP. Freeze.** After this:
bug fixes only.

### M11 — Eval, docs, release (Sat afternoon → Sun Nov 29)
**Build:** `eval/` — 20 tasks (forms, email, docs) + 10 attacks, run from an in-extension
`eval.html` page with real models (results JSON) and in mock mode; `eval/run.ts` formats
`docs/EVAL.md`: task success, attacks blocked (Twain vs naive), personal values sent to cloud,
cloud calls per task, median latencies per step. `docs/THREAT_MODEL.md` (threats covered,
controls, known limits incl. branch steering, no-Nano trade-off, passphrase loss).
README: one-line pitch, GIF of attack demo, architecture diagram (Mermaid), mode matrix,
setup in 3 steps, judge quick-start (guest mode + demo pages), eval table, limits, roadmap,
"Built during the submission period" section, license. Privacy policy page. `npm run build`
→ `release/twain.zip` + GitHub Release. Deploy site.
**Manual:** fresh Chrome profile follows README from zero in < 5 min. **STOP.**

### M12 — Video + submission (Sun Nov 29 → Mon Nov 30)
Human-led; Claude Code helps with captions file and Devpost text from `docs/`.
- Video ≤ 3:00, English, subtitles, uploaded public to YouTube. Script in section 4.
- Devpost: platform Web/Chrome; description (how Firebase AI Logic is used, features, value);
  repo link; video; hosted URL; 4–5 gallery images; thumbnail with BLOCKED stamp.
- Final checklist in section 5. Submit Monday evening IST.

---

## 4. Demo video script (≤ 3:00)
- 0:00–0:20 Hook: normal AI agent reads a page, hidden text hijacks it (simulated). Cut: Twain,
  same page → BLOCKED.
- 0:20–0:40 Problem + idea: agents read untrusted content and private data. Twain splits the
  agent: cloud plans blind, device holds the secrets. "Never the twain shall meet."
- 0:40–1:30 Real flow: demo inbox email with internship offer → open PDF → summary → "Fill the
  joining form" → split view (This laptop / Cloud saw) → review card → PAN approval → user submits.
- 1:30–1:55 Hybrid: badges per step; pull Wi-Fi → Nano plans and fills offline; reconnect.
- 1:55–2:20 Proof: eval table (attacks blocked Twain vs naive, 0 personal values to cloud, latency).
- 2:20–2:45 Under the hood: mode matrix, E2E-encrypted vault (Firestore shows ciphertext), App Check.
- 2:45–3:00 Close: what's next (Android, more surfaces), repo + site link.

## 5. Submission checklist
- [ ] Repo public, Apache-2.0 visible in About, all code + assets + instructions
- [ ] App calls Firebase AI Logic at runtime (hybrid modes), App Check on (debug token documented)
- [ ] Release zip + install steps; guest mode works without sign-in
- [ ] Hosted site live: landing, demo pages, attack pages, privacy policy
- [ ] Video ≤ 3:00, public on YouTube, English subtitles, shows the extension running
- [ ] Devpost text: Firebase AI Logic usage, features, value; "built during submission period"
- [ ] No real personal data anywhere; demo persona only
- [ ] EVAL.md and THREAT_MODEL.md linked from README

## 6. Risks and cut rules
| Risk | Signal | Action |
|---|---|---|
| Nano slow on CPU | M0 median > 8 s | Smaller inputs, more rules, cache field typing per site |
| Nano/Firebase hybrid fails in extension | M0 ext spike fails | Run AI calls in an extension page (side panel/offscreen); if still failing, report before M1 |
| Gmail DOM breaks | M5 selectors fail | Use demo inbox page for the video; keep Gmail as best-effort |
| Google sign-in setup blocked | M7 | Ship anonymous + local vault; show sync design in README |
| Time slip | Any milestone > 1.5× | Cut in this order: F23, F22, dark mode, F20 sync, F31 |
| Quota limits during judging | 429s | Cached demo plans + clear retry message |

## 7. Edge cases checklist (verify before freeze)
- Same person appears with different spellings → one tag or two? (document behaviour)
- Forms with multi-step wizards (fill current step only), iframes (skip cross-origin; tell user)
- Fields with no labels; duplicate labels; date inputs needing specific formats; select options
- Very long pages/PDFs (truncate with notice; chunk ≤ N chars per Nano call)
- Non-English content → F26 path
- Vault locked mid-task → prompt unlock, resume
- Model download in progress when task starts → queue with progress
- Two tasks at once → one active task; queue or block with message
- Side panel closed mid-task → task cancelled cleanly, map wiped
- Page changes during fill (SPA navigation) → abort with message
