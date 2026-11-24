// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
import { z } from 'zod';
import { FIELD_TYPES, TAG_TYPES, type Plan } from './types';

export const TagTypeSchema = z.enum(TAG_TYPES);
export const FieldTypeSchema = z.enum(FIELD_TYPES);
export const SensitivitySchema = z.enum(['HIGH', 'MEDIUM', 'LOW']);
export const SourceSchema = z.enum(['vault', 'email', 'doc', 'page', 'user']);
export const ContentSourceSchema = z.enum(['email', 'doc', 'page']);
export const TaskTypeSchema = z.enum(['fill_form', 'summarise', 'reply', 'extract_tasks', 'qa']);
export const InferenceModeSchema = z.enum(['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE', 'PREFER_IN_CLOUD', 'ONLY_IN_CLOUD']);
export const InferenceSourceSchema = z.enum(['on-device', 'cloud', 'rules']);

const FIELD_ALT = FIELD_TYPES.join('|');
const TAG_ALT = TAG_TYPES.join('|');

/** `vault.FULL_NAME` */
export const VAULT_REF_RE = new RegExp(`^vault\\.(${FIELD_ALT})$`);
/** `$s2.PAN` (output of step 2) */
export const STEP_REF_RE = new RegExp(`^\\$s(\\d{1,2})\\.(${FIELD_ALT}|${TAG_ALT})$`);
/** `<PAN_1>` */
export const TAG_REF_RE = new RegExp(`^<(${TAG_ALT})_(\\d{1,4})>$`);
/** Any tag inside free text. */
export const TAG_IN_TEXT_RE = new RegExp(`<(${TAG_ALT})_(\\d{1,4})>`, 'g');

export const ValueRefSchema = z
  .string()
  .max(40)
  .refine((s) => VAULT_REF_RE.test(s) || STEP_REF_RE.test(s) || TAG_REF_RE.test(s), {
    message: 'Unknown value reference',
  });

export const FieldIdSchema = z.string().regex(/^f\d{1,3}$/);

export const LabeledValueSchema = z.object({
  id: z.string(),
  type: TagTypeSchema,
  raw: z.string(),
  source: SourceSchema,
  origin: z.string(),
  sensitivity: SensitivitySchema,
  tag: z.string().regex(TAG_REF_RE),
  fieldType: FieldTypeSchema.optional(),
});

export const TypedFieldSchema = z.object({
  id: FieldIdSchema,
  type: FieldTypeSchema,
  required: z.boolean(),
  topic: z
    .string()
    .max(120)
    .refine((t) => t.trim().split(/\s+/).length <= 12, { message: 'topic max 12 words' })
    .optional(),
});

/** Free text written by the planner. Short, single-purpose, no raw private values (checked elsewhere). */
const PlannerText = z.string().min(1).max(300);

export const StepSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('read_content'), source: ContentSourceSchema }).strict(),
  z
    .object({
      tool: z.literal('extract'),
      source: ContentSourceSchema,
      want: z.array(z.union([FieldTypeSchema, TagTypeSchema])).min(1).max(30),
    })
    .strict(),
  z.object({ tool: z.literal('fill_field'), field: FieldIdSchema, value: ValueRefSchema }).strict(),
  z
    .object({
      tool: z.literal('draft_text'),
      target: z.union([FieldIdSchema, z.literal('reply'), z.literal('summary')]),
      instruction: PlannerText,
      uses: z.array(ValueRefSchema).max(20),
    })
    .strict(),
  z.object({ tool: z.literal('ask_user'), question: PlannerText }).strict(),
]);

export const PlanSchema = z
  .object({
    taskType: TaskTypeSchema,
    steps: z.array(StepSchema).min(1).max(20),
  })
  .strict();

export function parsePlan(input: unknown): { ok: true; plan: Plan } | { ok: false; error: string } {
  const r = PlanSchema.safeParse(input);
  if (r.success) return { ok: true, plan: r.data as Plan };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

// ---- Reader output schemas (on-device model output is parsed with these; anything else is rejected)

export const SpansOutputSchema = z.object({
  spans: z
    .array(z.object({ text: z.string().min(1).max(200), type: TagTypeSchema }))
    .max(200),
});

export const FieldTypingOutputSchema = z.object({
  fields: z
    .array(
      z.object({
        id: FieldIdSchema,
        type: FieldTypeSchema,
        topic: z.string().max(120).optional(),
      }),
    )
    .max(200),
});

export const ExtractionOutputSchema = z.object({
  values: z
    .array(
      z.object({
        key: z.union([FieldTypeSchema, TagTypeSchema]),
        value: z.string().min(1).max(500),
      }),
    )
    .max(100),
});

export const DraftOutputSchema = z.object({
  text: z.string().min(1).max(4000),
});

export const TasksOutputSchema = z.object({
  tasks: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        due: z.string().max(40).optional(),
      }),
    )
    .max(50),
});
