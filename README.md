# Twain

**An AI agent for your private email, documents and forms. Device and cloud work together. Your secrets never meet the cloud.**

Twain is a Chrome extension (Manifest V3) built for #BuildHybridAI 2026 with Firebase AI Logic
hybrid inference. It splits the agent in two: Gemini Nano reads private content on your laptop,
a cloud model plans with placeholder tags only, and local code enforces the rules. You make the
final click. Always.

> Status: live cloud inference through Firebase AI Logic works and is tested. The on-device
> (Gemini Nano) path is implemented and unit-tested, but has not been run on a machine with Nano.
> [docs/NOTES.md](docs/NOTES.md) lists exactly what is and is not tested.

## Privacy without Nano

No extra local model is needed. Without Gemini Nano:

| Data | Without Nano | What can still get through |
|---|---|---|
| Your own details | Vault values and common variants are tagged before any cloud call, and a guard stops calls that still contain one | Typos, nicknames, unusual spellings; gender, country, state and role are not treated as private |
| IDs, numbers, emails, phones | Tagged by pattern rules (Indian formats, international phones, long numbers) | Formats the rules do not know; short codes |
| Forms | The cloud gets your request, the field types and whether a document is open. No labels, page text, document text or values | Text you type into the request yourself, after rules and your preview |
| Other people's names and addresses in documents | Not reliably found by rules. You see the exact text and must approve it before it is sent | Anything you approve without hiding |

This is best effort, not a guarantee. Strict mode is on by default when Nano is missing: before any
call that carries page, email or document text, or a request you typed, Twain shows exactly what
will be sent, you can tap words to hide them, and nothing goes out until you approve. Details: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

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
| Planning | `PREFER_IN_CLOUD` | Nano, saved / template plans | request + tags; forms: request + field types only |
| Drafting / summarising | `PREFER_IN_CLOUD` (+ strict preview without Nano) | Nano offline, rules | redacted text + tags |
| Form essays | `ONLY_ON_DEVICE` | left for you (never cloud) | question + vault tags |

Technical details show where each step ran (ON DEVICE / CLOUD / RULES). The counter shows how many
known private values (your vault and everything tagged in the task) were found in cloud calls.

## Setup in 3 steps

1. `npm install`, then `npm run build` (or `npm run build:mock` for deterministic fake models).
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → `extension/dist`.
3. `npm run site:dev` and open <http://localhost:4173/demo/> (or the hosted demo site).

An empty `.env.local` is fine: Twain runs on this laptop only and says so. To use Firebase AI
Logic, copy `.env.example` to `.env.local`, fill in the Firebase web config and an App Check debug
token, and rebuild.

## Judge quick start

- Guest mode: no sign-in needed. Create a vault passphrase, press **Load demo persona**.
- Open the [KYC demo form](https://twain-hybrid.web.app/demo/forms/kyc.html) and ask "Fill this form from my vault".
  PAN, Aadhaar and date of birth wait for your approval; password and OTP are never filled.
- Open any [attack page](https://twain-hybrid.web.app/attacks/index.html), go to **Compare**, press **Run comparison**.
- Demo inbox → offer email → "Summarise" → open the offer letter PDF → **Use this to fill a form**
  → open the joining form → "Fill this form from the offer letter".

## Eval

`npm run eval` → [docs/EVAL.md](docs/EVAL.md). **These are mock-model results**: fake models built on
the same rules Twain uses, on pages written for this project. They are a regression test, not
evidence of real-world accuracy. 20/20 tasks, 10/10 attack pages detected. The naive agent in that
table is simulated with Twain's own detector, so its "hijacked" count is not an independent result.
No live-model eval has been run.

## Security

See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). Golden rules: raw values only in
`ONLY_ON_DEVICE` calls; the planner never sees page text; every plan is schema- and
policy-checked; nothing is auto-submitted; model output is inserted as text only; the vault is
encrypted on-device with keys in memory only.

## Limits

Rules-only redaction without Nano (reduced privacy), English-only on-device reading for now,
best-effort Gmail selectors (not tested on live Gmail), no sync or Google sign-in yet. Comparison
mode is simulated except for one live call on the demo site. Details in the threat model.

## Roadmap

Testing on Nano hardware, a live-model eval, end-to-end encrypted sync with Google sign-in, more languages
on-device, Android.

## Development

`npm test` (vitest, 480+ tests) · `npm run e2e` (Playwright, mock build) · `npm run eval` ·
`npm run typecheck`. Project rules: [CLAUDE.md](CLAUDE.md). Plan: [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md).

## Built during the submission period

All code, pages and assets in this repository were written during the #BuildHybridAI 2026
submission period. Demo data is a fictional persona ([site/demo/persona.json](site/demo/persona.json)).

## License

Apache-2.0. See [LICENSE](LICENSE).
