<!--
SPDX-License-Identifier: Apache-2.0
Copyright 2026 The Twain authors

Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except
in compliance with the License. You may obtain a copy of the License at
http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software distributed under the License
is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
or implied. See the License for the specific language governing permissions and limitations.
-->

# @twain/core

The split-agent core of [Twain](../../README.md), usable in any agent. Not published to npm yet.

A planner (any cloud LLM) only ever sees **placeholder tags** like `<PAN_1>`. A local runner
validates its plan against a strict schema and a data-flow policy, runs it, and swaps the real
values back in on your machine. Injected instructions in content are detected and dropped first.

Pure TypeScript: no DOM, no network, no model. One dependency: `zod`.

## What is inside

| Module | Does |
|---|---|
| `redactor` | Rules for PAN, Aadhaar (Verhoeff), phones, emails, IFSC, accounts, cards (Luhn), amounts, dates, contextual names/addresses/orgs/ids |
| `vaultMatch` | The user's own details tagged everywhere, with variants (initials, surname-first, phone formats, formatted IDs, date formats) |
| `placeholders` | Consistent value ⇄ tag map per task; restore with HIGH-sensitivity hold; wipe |
| `schemas` | `PlanSchema` (strict, max 20 steps), value references, reader output schemas |
| `policy` | Data-flow rules: type compatibility, never-fill fields, approvals, cross-origin flows |
| `runner` | Validate (schema + policy) and execute a plan with your adapters |
| `detector` | Text rules for prompt injection: ignore-instructions, system mimicry, exfiltration, addressed-to-AI, secrecy, tool calls |

## Wire it into any agent (20 lines)

```ts
import { detectSpans, PlaceholderMap, runPlan, stripInjections, type RunnerAdapters } from '@twain/core';

export async function runAgent(email: string, request: string, llm: Models, origin = 'https://mail.example') {
  const { clean, removed } = stripInjections(email); // 1. drop injected instructions
  const map = new PlaceholderMap(); //                    2. raw values -> <TAG_n>, kept locally
  const redacted = map.redact(clean, detectSpans(clean), { source: 'email', origin });
  const plan = await llm.plan(`Request: ${request}\nTags: ${map.tagList().map((t) => t.tag).join(' ')}`);
  const adapters: RunnerAdapters = {
    content: () => ({ redacted, origin }),
    extract: async () => [],
    vault: () => null,
    draft: async (req) => ({ text: await llm.draft(req.instruction, req.content), source: 'cloud' }),
  };
  // 3. Schema + policy check, then run locally; real values come back only here.
  const ctx = { map, fields: [], targetOrigin: origin, userStartedChain: false, contentOrigins: { email: origin } };
  const out = await runPlan(plan, ctx, adapters);
  map.wipe(); //                                          4. one task, then forget
  return { ok: out.ok, rejection: out.rejection, reply: out.reply?.text, blocked: removed };
}
```

The same code is in [`examples/agent.ts`](examples/agent.ts) and is tested in
[`tests/example.test.ts`](tests/example.test.ts): the planner and drafter never see a raw value,
HIGH-sensitivity values (PAN, Aadhaar, account, IFSC, card, DOB) stay tagged in the reply until
you release them with `releaseHeld`, and a plan with an unknown tool is rejected.

For forms, pass typed fields (`{ id: 'f1', type: 'FULL_NAME', required: true }`) and a `vault`
adapter; the planner then needs nothing but the request and the field types.

## Guarantees and limits

- `runPlan` rejects the whole plan on any schema or policy violation; it never submits or sends.
- Rules miss names without a cue ("Meet Ravi Kumar"). Twain adds an on-device model (Gemini
  Nano) or a user preview for those; this package gives you the hooks, not a model.
- Same person, different spellings get different tags.

## Development

`npm test -w packages/core` · `npm run typecheck -w packages/core`

License: Apache-2.0.
