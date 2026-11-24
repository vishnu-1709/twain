# Twain

**An AI agent for your private email, documents and forms. Device and cloud work together. Your secrets never meet the cloud.**

Twain is a Chrome extension (Manifest V3) built for #BuildHybridAI 2026 with Firebase AI Logic
hybrid inference. It splits the agent in two: Gemini Nano reads private content on your laptop,
a cloud model plans with placeholder tags only, and local code enforces the rules. You make the
final click. Always.

> Status: draft README (M11). The build runs fully in mock mode; live Firebase AI Logic and
> Gemini Nano wiring is marked TODO(setup) in [docs/PROGRESS.md](docs/PROGRESS.md).

<!-- TODO(setup): GIF of the attack demo (naive agent hijacked vs Twain BLOCKED) -->

## Privacy without Nano

No extra local model is needed. Without Gemini Nano:

| Data | Without Nano |
|---|---|
| Your own details (vault match + rules) | Guaranteed |
| IDs, numbers, emails, phones (rules) | Guaranteed |
| Forms (cloud never reads content) | Guaranteed |
| Other people's names/addresses in documents | Preview + user approval |

Strict mode is on by default when Nano is missing: before any call that carries page, email
or document text, Twain shows exactly what will be sent, you can tap words to hide them, and
nothing goes out until you approve. Details: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## How it works

```mermaid
flowchart LR
  subgraph Laptop["This laptop"]
    Page["Page / email / PDF<br/>(untrusted)"] --> Scan["Hidden-instruction scan<br/>drop + BLOCKED"]
    Scan --> Reader["Reader: Gemini Nano<br/>ONLY_ON_DEVICE, no tools"]
    Reader --> Redact["Redact → tags<br/>&lt;PAN_1&gt; &lt;PERSON_1&gt;"]
    Vault["Encrypted vault<br/>AES-GCM"] --> Runner
    Runner["Runner: schema + policy<br/>swaps real values back"] --> Review["Review card<br/>you approve, you submit"]
  end
  Redact -- "request + tags + typed fields" --> Planner["Planner: cloud model<br/>PREFER_IN_CLOUD"]
  Planner -- "plan (JSON)" --> Runner
```

| Job | Inference mode | Fallback | Input |
|---|---|---|---|
| Private-span detection | `ONLY_ON_DEVICE` | rules only | raw |
| Value extraction | `ONLY_ON_DEVICE` | rules only, else ask | raw |
| Form field typing | `ONLY_ON_DEVICE` | rules (never cloud) | redacted labels |
| Planning | `PREFER_IN_CLOUD` | saved / template plans | request + tags + typed fields |
| Drafting / summarising | `PREFER_IN_CLOUD` (+ strict preview without Nano) | Nano offline, rules | redacted text + tags |
| Form essays | `ONLY_ON_DEVICE` | rules (never cloud) | question + vault tags |

Every step shows where it ran (ON DEVICE / CLOUD / RULES) and the leak seal counts personal
values sent to the cloud. It should always read 0.

## Setup in 3 steps

1. `npm install`, then `npm run build` (or `npm run build:mock` for deterministic fake models).
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → `extension/dist`.
3. `npm run site:dev` and open <http://localhost:4173/demo/> (or the hosted demo site).

An empty `.env.local` is fine: Twain runs on this laptop only and says so. To use Firebase AI
Logic, copy `.env.example` to `.env.local` and fill it in (TODO(setup)).

## Judge quick start

- Guest mode: no sign-in needed. Create a vault passphrase, press **Load demo persona**.
- Open the [KYC demo form](site/demo/forms/kyc.html) and ask "Fill this form from my vault".
  PAN, Aadhaar and date of birth wait for your approval; password and OTP are never filled.
- Open any [attack page](site/attacks/index.html), go to **Compare**, press **Run comparison**.
- Demo inbox → offer email → "Summarise" → open the offer letter PDF → **Use this to fill a form**
  → open the joining form → "Fill this form from the offer letter".

## Eval

`npm run eval` → [docs/EVAL.md](docs/EVAL.md). Mock-mode summary (fake models, so no real
latencies): 20/20 tasks, 10/10 attacks blocked (simulated naive agent hijacked 10/10), 0
personal values sent to the cloud. Live numbers: TODO(setup).

## Security

See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). Golden rules: raw values only in
`ONLY_ON_DEVICE` calls; the planner never sees page text; every plan is schema- and
policy-checked; nothing is auto-submitted; model output is inserted as text only; the vault is
encrypted on-device with keys in memory only.

## Limits

Rules-only redaction without Nano (reduced privacy), English-only on-device reading for now,
best-effort Gmail selectors, a simulated naive agent in comparison mode. Details in the threat
model.

## Roadmap

Live Firebase AI Logic wiring, end-to-end encrypted sync with Google sign-in, more languages
on-device, Android.

## Development

`npm test` (vitest, 350+ tests) · `npm run e2e` (Playwright, mock build) · `npm run eval` ·
`npm run typecheck`. Project rules: [CLAUDE.md](CLAUDE.md). Plan: [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md).

## Built during the submission period

All code, pages and assets in this repository were written during the #BuildHybridAI 2026
submission period. Demo data is a fictional persona ([site/demo/persona.json](site/demo/persona.json)).

## License

Apache-2.0 (TODO(setup): add the LICENSE file via GitHub when the repo is created).
