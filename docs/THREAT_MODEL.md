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

## Known limits

- **Branch steering.** A page can still influence *which* of the user's own requests looks
  reasonable (for example, wording that makes "summarise" emphasise one line). Twain stops
  injected *actions* and keeps private values local; it cannot guarantee a summary is unbiased.
- **No-Nano trade-off.** Without Gemini Nano, redaction is rules-only. Names and addresses in
  free text without a cue ("Dear …", "Name: …") can be missed, and field typing runs in the cloud
  on redacted labels. The panel shows REDUCED PRIVACY.
- **Languages.** Only English is treated as on-device-readable until M0 confirms more. Other
  scripts stop and ask; continuing uses rules only (names may not be caught).
- **Same person, different spellings** get different tags ("Asha Raman" vs "A. Raman").
- **Label ambiguity.** Field typing is by label. A vault value can land in a field with a
  similar type but different meaning (for example vault role "Student" into "Role offered").
  The review card shows every value before filling; nothing is filled without the user.
- **Passphrase loss.** Without the passphrase or the recovery code the vault cannot be opened.
  There is no server-side recovery by design.
- **Gmail DOM changes.** Selectors are best-effort with a text fallback; the demo inbox mirrors
  Gmail's structure for the video.
- **Hidden-text heuristics.** Text drawn over images, canvas text, and text inside cross-origin
  iframes are not analysed (frames are skipped and reported).
- **Comparison mode is simulated.** The naive agent never calls a model; its transcript shows
  what a naive agent following the page would do.

## TODO(setup)

- Confirm the inference-source field from Firebase AI Logic and that `ONLY_ON_DEVICE` never
  falls back to the cloud (the guard already rejects a cloud answer to an on-device call).
- App Check enforcement for AI Logic; debug token handling for judges.
- Firestore rules tests in the emulator; Google sign-in for sync.
