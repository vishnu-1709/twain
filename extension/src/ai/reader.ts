// Reader: the only component that sees raw content. Gemini Nano via ONLY_ON_DEVICE, strict
// JSON, no tools. Falls back to rules — never to the cloud with raw content (golden rule 2).
import { essayTopic, typeField } from '../core/fieldTyper';
import { extractByRules } from '../core/extractRules';
import type { PlaceholderMap } from '../core/placeholders';
import { detectSpans, locateSpans, mergeSpans } from '../core/redactor';
import { vaultSpans } from '../core/vaultMatch';
import { ExtractionOutputSchema, FieldTypingOutputSchema, SpansOutputSchema } from '../core/schemas';
import { chunk } from '../core/text';
import {
  FIELD_TO_TAG,
  isFieldType,
  isNeverFill,
  type ContentSource,
  type FieldType,
  type InferenceSource,
  type LabeledValue,
  type Span,
  type TagType,
  type TypedField,
} from '../core/types';
import type { FieldDescriptor } from '../shared/messages';
import { callModel, GoldenRuleError } from './models';
import { callOptions, canUseAny, canUseOnDevice, reasonOf, timeoutsOf, type AiContext, type FallbackReason } from './context';
import { getPrompt } from './prompts';

const MAX_CHUNKS = 6;

export async function findPrivateSpans(raw: string, ctx: AiContext): Promise<{ spans: Span[]; source: InferenceSource; fallback?: FallbackReason }> {
  const rules = mergeSpans(detectSpans(raw), vaultSpans(raw, ctx.vaultEntries?.() ?? {}));
  if (!canUseOnDevice(ctx)) return { spans: rules, source: 'rules', fallback: 'unavailable' };
  try {
    const found: { text: string; type: TagType }[] = [];
    for (const c of chunk(raw).slice(0, MAX_CHUNKS)) {
      const r = await callModel(
        {
          job: 'spans',
          mode: 'ONLY_ON_DEVICE',
          rawAllowed: true,
          schema: SpansOutputSchema,
          system: getPrompt('reader_spans_system'),
          prompt: c.text,
          input: { text: c.text },
          timeoutMs: timeoutsOf(ctx).onDevice,
        },
        ctx.backend,
        callOptions(ctx),
      );
      found.push(...r.data.spans);
    }
    return { spans: mergeSpans(rules, locateSpans(raw, found)), source: 'on-device' };
  } catch (e) {
    if (e instanceof GoldenRuleError) throw e;
    return { spans: rules, source: 'rules', fallback: reasonOf(e) };
  }
}

export interface TypedFieldsResult {
  fields: TypedField[];
  /** Redacted labels (what a cloud-capable call may see). */
  redactedLabels: Record<string, string>;
  source: InferenceSource;
  fallback?: FallbackReason;
}

/** Field typing: on the device (ONLY_ON_DEVICE, redacted labels) or rules. Never the cloud. */
export async function typeFields(
  descriptors: FieldDescriptor[],
  map: PlaceholderMap,
  meta: { origin: string },
  ctx: AiContext,
): Promise<TypedFieldsResult> {
  const redactedLabels: Record<string, string> = {};
  const rulesTypes: Record<string, FieldType> = {};
  for (const d of descriptors) {
    const label = d.label || d.placeholder || d.name;
    const spans = mergeSpans(detectSpans(label), vaultSpans(label, ctx.vaultEntries?.() ?? {}));
    redactedLabels[d.id] = map.redact(label, spans, { source: 'page', origin: meta.origin }).slice(0, 160);
    rulesTypes[d.id] = typeField({
      label: d.label,
      name: d.name,
      inputType: d.inputType,
      autocomplete: d.autocomplete,
      placeholder: d.placeholder,
      tag: d.tag,
      ...(d.options ? { options: d.options } : {}),
    });
  }
  const build = (modelTypes: Record<string, { type: FieldType; topic?: string }>): TypedField[] =>
    descriptors.map((d) => {
      const rule = rulesTypes[d.id]!;
      const model = modelTypes[d.id];
      // Safety first: if either side says never-fill, it is never-fill.
      let type: FieldType = model?.type ?? rule;
      if (isNeverFill(rule)) type = rule;
      if (d.inputType === 'password') type = 'PASSWORD';
      const f: TypedField = { id: d.id, type, required: d.required };
      if (type === 'ESSAY') f.topic = essayTopic(model?.topic || redactedLabels[d.id]!) || 'the question';
      return f;
    });

  // Labels are page text: they are typed on the device or by rules, never in the cloud.
  if (!canUseOnDevice(ctx) || descriptors.length === 0) {
    return { fields: build({}), redactedLabels, source: 'rules', ...(descriptors.length ? { fallback: 'unavailable' as const } : {}) };
  }
  const lines = descriptors.map((d) => `${d.id}: "${redactedLabels[d.id]}" (${d.tag}${d.inputType && d.tag === 'input' ? ` ${d.inputType}` : ''})`);
  try {
    const r = await callModel(
      {
        job: 'field_typing',
        mode: 'ONLY_ON_DEVICE',
        rawAllowed: false,
        schema: FieldTypingOutputSchema,
        system: getPrompt('reader_fields_system'),
        prompt: lines.join('\n'),
        input: { fields: descriptors.map((d) => ({ id: d.id, label: redactedLabels[d.id], tag: d.tag, inputType: d.inputType })) },
        timeoutMs: timeoutsOf(ctx).onDevice,
      },
      ctx.backend,
      callOptions(ctx),
    );
    const modelTypes: Record<string, { type: FieldType; topic?: string }> = {};
    for (const f of r.data.fields) modelTypes[f.id] = { type: f.type, ...(f.topic ? { topic: f.topic } : {}) };
    return { fields: build(modelTypes), redactedLabels, source: r.source };
  } catch (e) {
    if (e instanceof GoldenRuleError) throw e;
    return { fields: build({}), redactedLabels, source: 'rules', fallback: reasonOf(e) };
  }
}

function present(raw: string, value: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  return norm(raw).includes(norm(value));
}

/** Value extraction: ONLY_ON_DEVICE on raw content; rules as fallback. Values are registered in the map. */
export async function extractValues(
  raw: string,
  want: (FieldType | TagType)[],
  meta: { source: ContentSource; origin: string },
  map: PlaceholderMap,
  ctx: AiContext,
  hints: Partial<Record<string, string[]>> = {},
): Promise<{ values: LabeledValue[]; source: InferenceSource; fallback?: FallbackReason }> {
  const safeWant = want.filter((k) => !(isFieldType(k) && isNeverFill(k)));
  let items: { key: FieldType | TagType; value: string }[] = [];
  let source: InferenceSource = 'rules';
  let fallback: FallbackReason | undefined;
  if (canUseOnDevice(ctx) && safeWant.length) {
    try {
      const text = chunk(raw, 6000)[0]?.text ?? '';
      const r = await callModel(
        {
          job: 'extract',
          mode: 'ONLY_ON_DEVICE',
          rawAllowed: true,
          schema: ExtractionOutputSchema,
          system: getPrompt('reader_extract_system'),
          prompt: `Wanted: ${safeWant.map((k) => (hints[k]?.length ? `${k} (for "${hints[k]!.join('", "')}")` : k)).join(', ')}\n---\n${text}`,
          input: { text, want: safeWant, hints },
          timeoutMs: timeoutsOf(ctx).onDevice,
        },
        ctx.backend,
        callOptions(ctx),
      );
      // Never accept invented values: each must appear in the raw text.
      items = r.data.values.filter((v) => (safeWant as string[]).includes(v.key) && present(raw, v.value));
      source = 'on-device';
    } catch (e) {
      if (e instanceof GoldenRuleError) throw e;
      fallback = reasonOf(e);
    }
  } else if (!canUseOnDevice(ctx)) fallback = 'unavailable';
  // Rules fill gaps (and are everything when Nano is unavailable).
  const have = new Set(items.map((i) => i.key));
  for (const it of extractByRules(raw, safeWant, hints)) if (!have.has(it.key)) items.push(it);

  const values: LabeledValue[] = [];
  for (const it of items) {
    if (!present(raw, it.value)) continue; // never accept invented values
    const tagType: TagType | null = isFieldType(it.key) ? FIELD_TO_TAG[it.key] : (it.key as TagType);
    if (!tagType) continue;
    values.push(
      map.assign({
        type: tagType,
        raw: it.value,
        source: meta.source,
        origin: meta.origin,
        ...(isFieldType(it.key) ? { fieldType: it.key } : {}),
      }),
    );
  }
  return { values, source, ...(fallback ? { fallback } : {}) };
}
