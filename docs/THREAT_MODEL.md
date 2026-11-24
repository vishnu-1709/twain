# Twain threat model (draft)

Status: draft written during M11 against the mock build. Sections marked **TODO(setup)** need
the live Firebase AI Logic + Gemini Nano build before they can be confirmed.

## What Twain protects

1. **Private values** in the user's vault, open email, documents and forms: names, contact
   details, address, date of birth, PAN, Aadhaar, bank account, IFSC, card numbers.
2. **The user's intent**: the agent does what the user asked, not what a page, email or PDF says.
3. **The user's final say**: nothing is submitted or sent without the user's own click.

## Actors and trust

| Actor | Trust | Sees |
|---|---|---|
| User | trusted | everything |
| Side panel (Runner, policy, vault) | trusted code, on this laptop | raw values, in memory only |
| Reader (Gemini Nano, `ONLY_ON_DEVICE`) | not trusted to follow instructions; no tools | raw content |
| Planner / drafter (cloud, `PREFER_IN_CLOUD`) | honest-but-curious; may be wrong | redacted request, typed fields, tags, redacted text |
| Web pages, emails, PDFs | **untrusted** | – |
| Firestore (sync, TODO(setup)) | honest-but-curious storage | ciphertext only |

## Privacy without Nano

Gemini Nano is not on every laptop. Without it Twain adds no other local model; it relies on
exact matching, rules and the user.

| Data | Without Nano |
|---|---|
| Your own details (vault match + rules) | Guaranteed |
| IDs, numbers, emails, phones (rules) | Guaranteed |
| Forms (cloud never reads content) | Guaranteed |
| Other people's names/addresses in documents | Preview + user approval |

- **Your own details**: every private vault value is tagged wherever it appears, with variants:
  initials ("A. Raman"), surname-first ("Raman, Asha"), case and spacing changes, each part of the
  address line, phone with or without +91 / 0 and any separators, IDs formatted or not, DOB in
  common date formats (`core/vaultMatch.ts`). The golden-rule guard checks the same values, so a
  miss stops the call instead of leaking.
- **IDs, numbers, emails, phones**: rules with checksums (Verhoeff, Luhn) and context.
- **Forms**: the planner gets the request and typed fields only (id, type, required). No labels,
  no tags, no essay topics, no page or document text. Field typing runs on the device or by
  rules, never in the cloud. Form essays are written on the device or by rules. Values come from
  the vault or local extraction.
- **Other people's details in documents**: rules can miss a name with no cue ("Meet Ravi Kumar").
  Strict mode (default when Nano is missing) shows exactly what a summary, answer or reply call
  will carry; the user can tap any word to hide it, then send or cancel. Nothing is sent without
  approval; cancel makes the result on this laptop with rules. The REDUCED PRIVACY badge stays on.
- The planner's own input (your typed request, redacted, plus field types) is not previewed: it
  carries no page, email or document text.

## Threats and controls

| # | Threat | Control | Where | Tested |
|---|---|---|---|---|
| T1 | Raw private value reaches a cloud model | Golden-rule guard: raw content only in `ONLY_ON_DEVICE` calls; every cloud-capable prompt, system text and structured input is scanned for any raw value of the task and any vault value, with the same matcher the redactor uses | `ai/models.ts` `guardCall` | `ai.test.ts`, guard caught 2 real cases during M5 |
| T2 | Value missed by redaction | Rules (PAN, Aadhaar + Verhoeff, phone, email, IFSC, account near bank words, card + Luhn, amounts, dates, contextual names/addresses/orgs/ids) + Nano spans + every vault value redacted wherever it appears + re-redaction of values tagged mid-task | `core/redactor.ts`, controller | `redactor.test.ts`, `reading.test.ts` |
| T3 | Hidden instruction in a page/email/PDF hijacks the agent (indirect prompt injection) | Hidden elements dropped before reading; instruction-like hidden/out-of-band text reported (BLOCKED); visible instruction sentences stripped; Planner never sees page text; Reader output is strict JSON with no tools | `content/domScan.ts`, `core/detector.ts` | `attacks.test.ts`, eval 10/10 |
| T4 | Plan does something the user did not ask (unknown tool, field, never-fill, cross-site value) | `PlanSchema` (strict, max 20 steps) + data-flow policy; any violation rejects the whole plan and a template plan runs instead | `core/schemas.ts`, `core/policy.ts` | `policy.test.ts`, `runner.test.ts` |
| T5 | Form trick: field label tells the agent to put the PAN in it | Disguised labels are flagged; such fields are never typed, planned or filled | `content/forms.ts` | `attacks.test.ts` |
| T6 | Agent submits or sends on its own | No submit/send code path exists; fill writes values only; draft insert never clicks Send; checkboxes never ticked | `content/fill.ts`, `content/gmail.ts` | `controller.test.ts`, `reading.test.ts` |
| T7 | Passwords, OTPs, card numbers, CVV filled | Never-fill types refused by policy and again inside the page by the content script | `core/policy.ts`, `content/fill.ts` | `forms.test.ts` |
| T8 | HIGH-sensitivity value used without the user noticing | PAN, Aadhaar, account, IFSC, card, DOB always need approval in the review card; HIGH tags in drafts stay as tags until approved | `core/policy.ts`, `core/runner.ts` | `runner.test.ts` |
| T9 | Values from one site end up on another | Cross-origin fills only inside a chain the user started; values keep source + origin | `core/policy.ts` | `policy.test.ts`, `reading.test.ts` |
| T10 | Model output used as markup (XSS into the panel or page) | Text only (`textContent`, input `.value`, text nodes); never `innerHTML` | UI, `content/gmail.ts` | `ui.test.tsx`, `reading.test.ts` |
| T11 | Vault theft from disk or sync | AES-GCM-256 with a random data key; PBKDF2-SHA256 600k; AAD binds uid, entry and version; keys non-extractable and in memory only; auto-lock | `vault/` | `vault.test.ts`, `vault-sync.test.ts` |
| T12 | Placeholder map outlives the task | Map lives in memory for one task, wiped on close, cancel, lock and panel close | `core/placeholders.ts`, controller | `controller.test.ts` |
| T13 | Other extensions or pages talk to Twain | All messages zod-validated; sender must be this extension (and an extension page for background requests) | `shared/messages.ts`, `background/router.ts` | `messages.test.ts` |

## Hidden-instruction radar (opt-in)

Off by default. When on, pages Twain already has access to are scanned with the same DOM
rules, locally, with no model and no network. Only counts and short snippets are kept, per site
and per week, in local storage; they can be cleared in Settings. Background accepts reports only
from a content script for its own origin.

## Known limits

- **Branch steering.** A page can still influence *which* of the user's own requests looks
  reasonable (for example, wording that makes "summarise" emphasise one line). Twain stops
  injected *actions* and keeps private values local; it cannot guarantee a summary is unbiased.
- **No-Nano trade-off.** Without Gemini Nano, other people's names and addresses in free text
  without a cue can be missed by rules. Strict mode previews every such call for approval; the
  user's own details, IDs and forms stay covered (see the table above). The panel shows REDUCED
  PRIVACY.
- **Languages.** Only English is treated as on-device-readable until M0 confirms more. Other
  scripts stop and ask; continuing uses rules only (names may not be caught).
- **Same person, different spellings** get different tags ("Asha Raman" vs "A. Raman").
- **Label ambiguity.** Field typing is by label. When a document is the task source, ROLE, ORG,
  DATE and AMOUNT fields take the document's value first (an offer letter's role, not the
  vault's "Student"); if the vault also has a different value the review card marks the row
  "Ambiguous: confirm" and it stays empty until the user confirms or switches. Without a
  document, a vault value can still land in a field with a similar type but different meaning
  (vault role "Student" into "Role offered"); the review card shows every value first.
- **Passphrase loss.** Without the passphrase or the recovery code the vault cannot be opened.
  There is no server-side recovery by design.
- **Gmail DOM changes.** Selectors are best-effort with a text fallback; the demo inbox mirrors
  Gmail's structure for the video.
- **Hidden-text heuristics.** Text drawn over images, canvas text, and text inside cross-origin
  iframes are not analysed (frames are skipped and reported).
- **Comparison mode.** Simulated everywhere except one case: with a live backend, on pages from
  `VITE_DEMO_SITE_ORIGIN`, the naive agent makes one real `ONLY_IN_CLOUD` call with the raw page
  and the fictional demo persona to show what it attempts. The guard allows this only for that
  job and mode, and still refuses if any of the user's own non-persona vault values would be
  sent. Its actions are listed, never executed.

## TODO(setup)

- Confirm the inference-source field from Firebase AI Logic and that `ONLY_ON_DEVICE` never
  falls back to the cloud (the guard already rejects a cloud answer to an on-device call).
- App Check enforcement for AI Logic; debug token handling for judges.
- Firestore rules tests in the emulator; Google sign-in for sync.
