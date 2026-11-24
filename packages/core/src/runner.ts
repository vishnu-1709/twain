// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Runner: validates a plan, enforces policy, executes it with injected adapters, and swaps
// real values back in locally. It never submits or sends; it returns proposals for review.
import { maskValue } from './mask';
import { checkPlan, compatible, describeViolation, parseRef, type PolicyContext, type Violation } from './policy';
import { parsePlan, TAG_IN_TEXT_RE } from './schemas';
import type { PlaceholderMap } from './placeholders';
import {
  FIELD_TO_TAG,
  isFieldType,
  type ContentSource,
  type FieldType,
  type InferenceSource,
  type LabeledValue,
  type Plan,
  type Sensitivity,
  type TagType,
  type TaskType,
  type TypedField,
} from './types';

export interface DraftRequest {
  taskType: TaskType;
  target: string;
  instruction: string;
  /** Tags the draft may use. */
  uses: string[];
  /** Redacted content (tags only). */
  content: string;
  field?: TypedField;
}

export interface RunnerAdapters {
  /** Redacted content for a source, prepared before planning. */
  content(source: ContentSource): { redacted: string; origin: string } | null;
  /** On-device extraction. Returned values must already be registered in the map. */
  extract(source: ContentSource, want: (FieldType | TagType)[]): Promise<LabeledValue[]>;
  /** Vault lookup. Returned value must already be registered in the map. */
  vault(type: FieldType): LabeledValue | null;
  /** Drafting (cloud-capable): gets redacted text and tags only. */
  draft(req: DraftRequest): Promise<{ text: string; source: InferenceSource }>;
}

export interface ProposedFill {
  fieldId: string;
  fieldType: FieldType;
  kind: 'value' | 'draft';
  value: string;
  display: string;
  tag?: string;
  valueType?: TagType;
  sensitivity: Sensitivity;
  source: string;
  origin: string;
  needsApproval: boolean;
  /** HIGH values inside a draft that are still tags. */
  held: LabeledValue[];
  inferenceSource?: InferenceSource;
}

export interface DraftOutput {
  text: string;
  held: LabeledValue[];
  source: InferenceSource;
  /** Draft text with tags, as produced (for the "Cloud saw" view). */
  tagged: string;
}

export interface StepLog {
  step: number;
  tool: string;
  status: 'ok' | 'skipped' | 'missing' | 'error';
  ms: number;
  note?: string;
  source?: InferenceSource;
}

export interface RunOutput {
  ok: boolean;
  violations: Violation[];
  rejection?: string;
  fills: ProposedFill[];
  reply?: DraftOutput;
  summary?: DraftOutput;
  questions: string[];
  log: StepLog[];
}

export interface RunContext {
  map: PlaceholderMap;
  fields: TypedField[];
  targetOrigin: string;
  userStartedChain: boolean;
  contentOrigins: Partial<Record<ContentSource, string>>;
  now?: () => number;
}

export function policyContextFor(ctx: RunContext): PolicyContext {
  return {
    fields: ctx.fields,
    tags: ctx.map,
    targetOrigin: ctx.targetOrigin,
    contentOrigins: ctx.contentOrigins,
    userStartedChain: ctx.userStartedChain,
    rawValues: ctx.map.rawValues(),
  };
}

/** Validate (schema + policy) and run. `input` may be untrusted model output. */
export async function runPlan(input: unknown, ctx: RunContext, adapters: RunnerAdapters): Promise<RunOutput> {
  const now = ctx.now ?? (() => Date.now());
  const parsed = parsePlan(input);
  const empty = { fills: [], questions: [], log: [] };
  if (!parsed.ok) return { ok: false, violations: [], rejection: `invalid plan: ${parsed.error}`, ...empty };
  const plan: Plan = parsed.plan;
  const policy = checkPlan(plan, policyContextFor(ctx));
  if (!policy.ok) {
    return { ok: false, violations: policy.violations, rejection: policy.violations.map(describeViolation).join('; '), ...empty };
  }

  const fieldsById = new Map(ctx.fields.map((f) => [f.id, f]));
  const outputs = new Map<number, LabeledValue[]>();
  const out: RunOutput = { ok: true, violations: [], fills: [], questions: [], log: [] };

  const resolve = (ref: string): LabeledValue | null => {
    const info = parseRef(ref);
    if (!info) return null;
    if (info.kind === 'vault') return adapters.vault(info.key as FieldType);
    if (info.kind === 'tag') return ctx.map.get(ref) ?? null;
    const vals = outputs.get(info.step ?? 0) ?? [];
    return (
      vals.find((v) => v.fieldType === info.key) ??
      vals.find((v) => v.type === info.key && (!v.fieldType || !isFieldType(info.key))) ??
      (isFieldType(info.key) ? vals.find((v) => !v.fieldType && v.type === FIELD_TO_TAG[info.key as FieldType]) : undefined) ??
      null
    );
  };

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i]!;
    const n = i + 1;
    const t0 = now();
    const log = (status: StepLog['status'], extra: Partial<StepLog> = {}) =>
      out.log.push({ step: n, tool: step.tool, status, ms: now() - t0, ...extra });
    try {
      switch (step.tool) {
        case 'read_content': {
          const c = adapters.content(step.source);
          log(c ? 'ok' : 'missing');
          break;
        }
        case 'extract': {
          const vals = await adapters.extract(step.source, step.want);
          outputs.set(n, vals);
          log('ok', { note: `${vals.length} values`, source: 'on-device' });
          break;
        }
        case 'fill_field': {
          const field = fieldsById.get(step.field)!;
          const value = resolve(step.value);
          if (!value) {
            log('missing', { note: step.value });
            break;
          }
          // Runtime re-check with the actual value (the plan was checked with declared refs).
          if (!compatible(field.type, value.type, value.fieldType)) {
            log('skipped', { note: 'type mismatch at runtime' });
            break;
          }
          if (value.source !== 'vault' && value.source !== 'user' && value.origin !== ctx.targetOrigin && !ctx.userStartedChain) {
            log('skipped', { note: 'cross-origin value outside a chain' });
            break;
          }
          out.fills.push({
            fieldId: field.id,
            fieldType: field.type,
            kind: 'value',
            value: value.raw,
            display: maskValue(value.raw, value.sensitivity),
            tag: value.tag,
            valueType: value.type,
            sensitivity: value.sensitivity,
            source: value.source,
            origin: value.origin,
            needsApproval: value.sensitivity === 'HIGH',
            held: [],
          });
          log('ok');
          break;
        }
        case 'draft_text': {
          const tags = step.uses.map((r) => resolve(r)?.tag).filter((t): t is string => Boolean(t));
          const content = (['email', 'doc', 'page'] as const)
            .map((s) => adapters.content(s)?.redacted)
            .filter(Boolean)
            .join('\n\n');
          const field = fieldsById.get(step.target);
          const res = await adapters.draft({
            taskType: plan.taskType,
            target: step.target,
            instruction: step.instruction,
            uses: tags,
            content,
            ...(field ? { field } : {}),
          });
          // Only tags this task issued survive; unknown tags are removed.
          const tagged = res.text.replace(TAG_IN_TEXT_RE, (t) => (ctx.map.has(t) ? t : ''));
          const restored = ctx.map.restore(tagged, { allowHigh: step.target === 'summary' });
          const draft: DraftOutput = { text: restored.text, held: restored.held, source: res.source, tagged };
          if (step.target === 'reply') out.reply = draft;
          else if (step.target === 'summary') out.summary = draft;
          else if (field) {
            out.fills.push({
              fieldId: field.id,
              fieldType: field.type,
              kind: 'draft',
              value: restored.text,
              display: restored.text,
              sensitivity: restored.held.length ? 'HIGH' : 'LOW',
              source: 'draft',
              origin: 'draft',
              needsApproval: restored.held.length > 0,
              held: restored.held,
              inferenceSource: res.source,
            });
          }
          log('ok', { source: res.source });
          break;
        }
        case 'ask_user':
          out.questions.push(ctx.map.restore(step.question, { allowHigh: false }).text);
          log('ok');
          break;
      }
    } catch (e) {
      log('error', { note: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }
  return out;
}

/** Restore held HIGH values in a draft after the user approves. */
export function releaseHeld(map: PlaceholderMap, tagged: string): string {
  return map.restore(tagged, { allowHigh: true }).text;
}
