// Planner: PREFER_IN_CLOUD. Input is the redacted request, typed fields and tags only —
// never page/email/doc text (golden rule 4). Output is parsed with PlanSchema; any problem
// falls back to deterministic template plans.
import { templatePlans } from '../core/planTemplates';
import { PlanSchema } from '@twain/core';
import type { ContentSource, FieldType, InferenceSource, Plan, TaskType, TypedField } from '@twain/core';
import { isNeverFill } from '@twain/core';
import { callModel, GoldenRuleError } from './models';
import { callOptions, canUseAny, reasonOf, timeoutsOf, withQuotaRetry, type AiContext, type FallbackReason } from './context';
import { cacheable, planCacheKey } from './planCache';
import { getPrompt } from './prompts';
import type { ZodType } from 'zod';

export const FIELDS_PER_PLAN = 16;

export interface PlannerInput {
  /** Redacted user request. */
  request: string;
  taskType: TaskType;
  fields: TypedField[];
  tags: { tag: string; type: string }[];
  vaultTypes: FieldType[];
  contentSource?: ContentSource;
}

export interface PlannerOutput {
  plans: Plan[];
  source: InferenceSource;
  fallback?: FallbackReason;
  /** Exactly what the planner was sent (for the "Cloud saw" view). */
  sent: string[];
  /** Plans reused from the plan cache after a failure. */
  fromCache?: number;
}

export function plannerPrompt(input: PlannerInput, fields: TypedField[]): string {
  const lines = [
    `Request: ${input.request}`,
    `Task type: ${input.taskType}`,
    `Sources open: ${input.contentSource ?? 'none'}`,
  ];
  // Forms: request, field types and whether a document is open. Not which vault fields exist.
  if (input.taskType !== 'fill_form') {
    lines.push(`Tags: ${input.tags.map((t) => `${t.tag} ${t.type}`).join(', ') || 'none'}`);
  }
  if (fields.length) {
    lines.push('Fields:');
    for (const f of fields) lines.push(`${f.id}: ${f.type}${f.required ? ' required' : ''}${f.topic ? ` topic "${f.topic}"` : ''}`);
  }
  return lines.join('\n');
}

export async function planTask(input: PlannerInput, ctx: AiContext): Promise<PlannerOutput> {
  const templates = (fields: TypedField[]) =>
    templatePlans({
      taskType: input.taskType,
      request: input.request,
      fields,
      vaultTypes: input.vaultTypes,
      tags: input.tags,
      ...(input.contentSource ? { contentSource: input.contentSource } : {}),
    });

  // Never-fill fields (password, OTP, card, CVV) cannot be planned, so they are not sent at all.
  const plannable = input.fields.filter((f) => !isNeverFill(f.type));
  const groups: TypedField[][] = [];
  if (input.taskType === 'fill_form' && plannable.length > FIELDS_PER_PLAN) {
    for (let i = 0; i < plannable.length; i += FIELDS_PER_PLAN) groups.push(plannable.slice(i, i + FIELDS_PER_PLAN));
  } else groups.push(plannable);
  if (input.taskType === 'fill_form' && plannable.length === 0) return { plans: templates([]), source: 'rules', sent: [] };

  if (!canUseAny(ctx)) {
    return { plans: groups.flatMap(templates), source: 'rules', fallback: 'unavailable', sent: [] };
  }

  const plans: Plan[] = [];
  const sent: string[] = [];
  // Badge: the strongest place any group was planned. A mixed plan says CLOUD, plus a note.
  const sources = new Set<InferenceSource>();
  let fallback: FallbackReason | undefined;
  let fromCache = 0;
  for (const group of groups) {
    const prompt = plannerPrompt(input, group);
    const key = planCacheKey({ ...input, fields: group }, ctx.cacheScope);
    try {
      const r = await withQuotaRetry(ctx, () => callModel(
        {
          job: 'plan',
          mode: 'PREFER_IN_CLOUD',
          rawAllowed: false,
          schema: PlanSchema as unknown as ZodType<Plan>,
          system: getPrompt('planner_system'),
          prompt,
          input: { ...input, fields: group, vaultTypes: [] },
          timeoutMs: timeoutsOf(ctx).cloud,
        },
        ctx.backend,
        callOptions(ctx),
      ));
      sent.push(prompt);
      plans.push(r.data);
      if (cacheable(r.data)) ctx.planCache?.set(key, r.data);
      sources.add(r.source);
    } catch (e) {
      if (e instanceof GoldenRuleError) throw e;
      fallback = reasonOf(e);
      const cached = ctx.planCache?.get(key);
      if (cached) {
        plans.push(cached);
        fromCache++;
      } else plans.push(...templates(group));
      sources.add('rules');
    }
  }
  const source: InferenceSource = sources.has('cloud') ? 'cloud' : sources.has('on-device') ? 'on-device' : 'rules';
  return { plans, source, sent, ...(fallback ? { fallback } : {}), ...(fromCache ? { fromCache } : {}) };
}
