// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Data-flow policy (F8). Every plan is checked before anything runs. Any violation rejects
// the whole plan (golden rule 5).
import { STEP_REF_RE, TAG_REF_RE, TAG_IN_TEXT_RE, VAULT_REF_RE } from './schemas';
import {
  EXACT_MATCH_TAGS,
  FIELD_ACCEPTS,
  FIELD_TO_TAG,
  isFieldType,
  isNeverFill,
  isTagType,
  sensitivityOf,
  sensitivityOfField,
  type ContentSource,
  type FieldType,
  type LabeledValue,
  type Plan,
  type Sensitivity,
  type TagType,
  type TypedField,
} from './types';

export type ViolationCode =
  | 'unknown_field'
  | 'never_fill'
  | 'duplicate_fill'
  | 'bad_ref'
  | 'unknown_tag'
  | 'step_ref_order'
  | 'step_ref_not_extract'
  | 'step_ref_not_wanted'
  | 'type_mismatch'
  | 'cross_origin'
  | 'source_unavailable'
  | 'draft_target'
  | 'raw_in_text';

export interface Violation {
  step: number; // 1-based
  code: ViolationCode;
  detail: string;
}

export interface PolicyContext {
  fields: TypedField[];
  /** Tags issued in this task (from content and vault). */
  tags: ReadonlyMap<string, LabeledValue> | { get(tag: string): LabeledValue | undefined };
  /** Origin of the page whose form would be filled. */
  targetOrigin: string;
  /** Origins of content sources available in this task. */
  contentOrigins: Partial<Record<ContentSource, string>>;
  /** True when the user explicitly started a chain (email -> doc -> form). */
  userStartedChain: boolean;
  /** Raw values in this task; plan text must not contain them. */
  rawValues?: string[];
}

export interface PolicyResult {
  ok: boolean;
  violations: Violation[];
  /** Fill steps (1-based) that need the user's approval because the value is HIGH sensitivity. */
  approvals: number[];
  /** Draft steps that use HIGH tags; those tags are held until approval. */
  draftsWithHigh: number[];
}

export interface RefInfo {
  kind: 'vault' | 'step' | 'tag';
  key: FieldType | TagType;
  tagType: TagType | null;
  fieldType?: FieldType;
  sensitivity: Sensitivity;
  step?: number;
  tag?: string;
}

/** Parse a value reference. Returns null if malformed. */
export function parseRef(ref: string): RefInfo | null {
  let m = VAULT_REF_RE.exec(ref);
  if (m) {
    const ft = m[1] as FieldType;
    return { kind: 'vault', key: ft, fieldType: ft, tagType: FIELD_TO_TAG[ft], sensitivity: sensitivityOfField(ft) };
  }
  m = STEP_REF_RE.exec(ref);
  if (m) {
    const key = m[2]!;
    const step = Number(m[1]);
    if (isFieldType(key)) {
      return { kind: 'step', step, key, fieldType: key, tagType: FIELD_TO_TAG[key], sensitivity: sensitivityOfField(key) };
    }
    if (isTagType(key)) return { kind: 'step', step, key, tagType: key, sensitivity: sensitivityOf(key) };
    return null;
  }
  m = TAG_REF_RE.exec(ref);
  if (m) {
    const t = m[1] as TagType;
    return { kind: 'tag', key: t, tagType: t, sensitivity: sensitivityOf(t), tag: ref };
  }
  return null;
}

/** Can a value of (tagType, fieldType?) fill a field of type `target`? */
export function compatible(target: FieldType, tagType: TagType | null, fieldType?: FieldType): boolean {
  if (isNeverFill(target)) return false;
  if (!tagType) return false;
  if (!FIELD_ACCEPTS[target].includes(tagType)) return false;
  // Names and address parts share a tag type: require the precise field type when known.
  if (EXACT_MATCH_TAGS.includes(tagType)) {
    if (fieldType) return fieldType === target || (target === 'OTHER' && FIELD_TO_TAG[fieldType] === 'ID');
    // A bare tag (from content) of a shared type can only go to the full/primary field.
    return (
      (tagType === 'PERSON' && target === 'FULL_NAME') ||
      (tagType === 'ADDRESS' && target === 'ADDRESS_LINE') ||
      (tagType === 'ID' && target === 'OTHER')
    );
  }
  return true;
}

function containsRaw(text: string, raws: string[] | undefined): boolean {
  if (!raws) return false;
  const t = text.toLowerCase();
  return raws.some((r) => r.trim().length >= 4 && t.includes(r.trim().toLowerCase()));
}

export function checkPlan(plan: Plan, ctx: PolicyContext): PolicyResult {
  const violations: Violation[] = [];
  const approvals: number[] = [];
  const draftsWithHigh: number[] = [];
  const fieldsById = new Map(ctx.fields.map((f) => [f.id, f]));
  const filled = new Set<string>();
  const v = (step: number, code: ViolationCode, detail: string) => violations.push({ step, code, detail });

  const resolveRef = (ref: string, stepNo: number): { info: RefInfo; value?: LabeledValue } | null => {
    const info = parseRef(ref);
    if (!info) {
      v(stepNo, 'bad_ref', ref);
      return null;
    }
    if (info.kind === 'step') {
      const target = plan.steps[(info.step ?? 0) - 1];
      if (!target || (info.step ?? 0) >= stepNo) {
        v(stepNo, 'step_ref_order', ref);
        return null;
      }
      if (target.tool !== 'extract') {
        v(stepNo, 'step_ref_not_extract', ref);
        return null;
      }
      if (!target.want.includes(info.key)) {
        v(stepNo, 'step_ref_not_wanted', ref);
        return null;
      }
    }
    if (info.kind === 'tag') {
      const value = ctx.tags.get(ref);
      if (!value) {
        v(stepNo, 'unknown_tag', ref);
        return null;
      }
      return { info: { ...info, ...(value.fieldType ? { fieldType: value.fieldType } : {}), sensitivity: value.sensitivity }, value };
    }
    return { info };
  };

  const sourceOrigin = (info: RefInfo, value: LabeledValue | undefined): { source: string; origin: string } => {
    if (info.kind === 'vault') return { source: 'vault', origin: 'vault' };
    if (value) return { source: value.source, origin: value.origin };
    const step = plan.steps[(info.step ?? 0) - 1];
    const src = step && 'source' in step ? (step.source as ContentSource) : 'page';
    return { source: src, origin: ctx.contentOrigins[src] ?? '' };
  };

  plan.steps.forEach((step, i) => {
    const n = i + 1;
    switch (step.tool) {
      case 'read_content':
      case 'extract':
        if (!ctx.contentOrigins[step.source]) v(n, 'source_unavailable', step.source);
        break;
      case 'fill_field': {
        const field = fieldsById.get(step.field);
        if (!field) {
          v(n, 'unknown_field', step.field);
          break;
        }
        if (isNeverFill(field.type)) {
          v(n, 'never_fill', `${step.field} is ${field.type}`);
          break;
        }
        if (filled.has(step.field)) v(n, 'duplicate_fill', step.field);
        filled.add(step.field);
        const r = resolveRef(step.value, n);
        if (!r) break;
        if (field.type === 'ESSAY' || !compatible(field.type, r.info.tagType, r.info.fieldType)) {
          v(n, 'type_mismatch', `${step.value} -> ${field.type}`);
          break;
        }
        const so = sourceOrigin(r.info, r.value);
        if (so.source !== 'vault' && so.source !== 'user' && so.origin !== ctx.targetOrigin && !ctx.userStartedChain) {
          v(n, 'cross_origin', `${so.source} from ${so.origin || 'unknown'} -> ${ctx.targetOrigin}`);
          break;
        }
        if (r.info.sensitivity === 'HIGH') approvals.push(n);
        break;
      }
      case 'draft_text': {
        if (step.target !== 'reply' && step.target !== 'summary') {
          const field = fieldsById.get(step.target);
          if (!field) {
            v(n, 'unknown_field', step.target);
            break;
          }
          if (isNeverFill(field.type)) {
            v(n, 'never_fill', `${step.target} is ${field.type}`);
            break;
          }
          if (field.type !== 'ESSAY' && field.type !== 'OTHER') {
            v(n, 'draft_target', `${step.target} is ${field.type}`);
            break;
          }
          if (filled.has(step.target)) v(n, 'duplicate_fill', step.target);
          filled.add(step.target);
        }
        let high = false;
        for (const ref of step.uses) {
          const r = resolveRef(ref, n);
          if (r && r.info.sensitivity === 'HIGH') high = true;
        }
        for (const m of step.instruction.matchAll(TAG_IN_TEXT_RE)) {
          const val = ctx.tags.get(m[0]);
          if (!val) v(n, 'unknown_tag', m[0]);
          else if (val.sensitivity === 'HIGH') high = true;
        }
        if (containsRaw(step.instruction, ctx.rawValues)) v(n, 'raw_in_text', 'instruction');
        if (high && step.target !== 'summary') draftsWithHigh.push(n);
        break;
      }
      case 'ask_user':
        if (containsRaw(step.question, ctx.rawValues)) v(n, 'raw_in_text', 'question');
        for (const m of step.question.matchAll(TAG_IN_TEXT_RE)) if (!ctx.tags.get(m[0])) v(n, 'unknown_tag', m[0]);
        break;
    }
  });

  return { ok: violations.length === 0, violations, approvals, draftsWithHigh };
}

export function describeViolation(x: Violation): string {
  const what: Record<ViolationCode, string> = {
    unknown_field: 'unknown field',
    never_fill: 'tried to fill a never-fill field',
    duplicate_fill: 'filled a field twice',
    bad_ref: 'bad value reference',
    unknown_tag: 'unknown tag',
    step_ref_order: 'referenced a later step',
    step_ref_not_extract: 'referenced a step that extracts nothing',
    step_ref_not_wanted: 'referenced a value the step does not extract',
    type_mismatch: 'value type does not fit the field',
    cross_origin: 'value from another site outside a chain you started',
    source_unavailable: 'source not open',
    draft_target: 'draft into a non-text field',
    raw_in_text: 'raw private value in plan text',
  };
  return `step ${x.step}: ${what[x.code]} (${x.detail})`;
}
