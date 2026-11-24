// Drafter: PREFER_IN_CLOUD with redacted text and tags only. Offline, the SDK's hybrid
// mode runs it on Nano; with no model at all we use deterministic rules.
import { DraftOutputSchema } from '../core/schemas';
import { rulesDraft } from '../core/rulesDraft';
import type { DraftRequest } from '../core/runner';
import type { InferenceSource } from '../core/types';
import { callModel, GoldenRuleError } from './models';
import { callOptions, canUseAny, canUseOnDevice, reasonOf, timeoutsOf, withQuotaRetry, type AiContext, type FallbackReason } from './context';
import { getPrompt } from './prompts';

const MAX_DRAFT_CONTENT = 6000;

export function drafterPrompt(req: DraftRequest): string {
  const target =
    req.target === 'reply' ? 'an email reply' : req.target === 'summary' ? 'a note shown only to the user' : `the form field "${req.field?.topic ?? req.target}"`;
  return [
    `Write ${target}.`,
    `Instruction: ${req.instruction}`,
    `Tags you may use: ${req.uses.join(', ') || 'none'}`,
    req.content ? `Content (redacted):\n${req.content.slice(0, MAX_DRAFT_CONTENT)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function draftText(
  req: DraftRequest,
  ctx: AiContext,
  opts: { localOnly?: boolean } = {},
): Promise<{ text: string; source: InferenceSource; fallback?: FallbackReason; sent?: string }> {
  if (!canUseAny(ctx)) return { text: rulesDraft(req), source: 'rules', fallback: 'unavailable' };
  // Form essays: the question is page text, so it is answered on the device or by rules.
  if (opts.localOnly && !canUseOnDevice(ctx)) return { text: rulesDraft(req), source: 'rules', fallback: 'unavailable' };
  // Strict mode: the user sees exactly what this call carries, can hide words, and approves.
  if (ctx.reviewCloud && !opts.localOnly) {
    const ok = await ctx.reviewCloud({ job: req.target === 'reply' ? 'reply' : req.field ? 'essay' : 'summary', instruction: req.instruction, content: req.content });
    if (!ok) return { text: rulesDraft(req), source: 'rules', fallback: 'declined' };
    req = { ...req, instruction: ok.instruction, content: ok.content };
  }
  const prompt = drafterPrompt(req);
  try {
    const r = await withQuotaRetry(ctx, () => callModel(
      {
        job: 'draft',
        mode: opts.localOnly ? 'ONLY_ON_DEVICE' : 'PREFER_IN_CLOUD',
        rawAllowed: false,
        schema: DraftOutputSchema,
        system: getPrompt('drafter_system'),
        prompt,
        input: { ...req, content: req.content.slice(0, MAX_DRAFT_CONTENT) },
        timeoutMs: timeoutsOf(ctx).cloud,
      },
      ctx.backend,
      callOptions(ctx),
    ));
    return { text: r.data.text, source: r.source, sent: prompt };
  } catch (e) {
    if (e instanceof GoldenRuleError) throw e;
    return { text: rulesDraft(req), source: 'rules', fallback: reasonOf(e) };
  }
}
