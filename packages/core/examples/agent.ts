// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
//
// Wiring @twain/core into any agent: the README shows the body of `runAgent`.
import { detectSpans, PlaceholderMap, runPlan, stripInjections, type RunnerAdapters } from '../src/index';

/** Your models: `plan` may be a cloud LLM (sees tags only), `draft` writes text with tags. */
export interface Models {
  plan(prompt: string): Promise<unknown>;
  draft(instruction: string, redacted: string): Promise<string>;
}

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
