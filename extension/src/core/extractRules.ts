// Rules-only value extraction from raw text ("Key: Value" lines + span rules).
// Fallback when the on-device model is unavailable, and the baseline for fake models.
import { typeField } from './fieldTyper';
import { detectSpans } from '@twain/core';
import { FIELD_TO_TAG, isFieldType, isNeverFill, type FieldType, type TagType } from '@twain/core';

export interface ExtractedItem {
  key: FieldType | TagType;
  value: string;
}

const KV_RE = /^\s*([A-Za-z][A-Za-z ()/&.'-]{1,48}?)\s*[:\-–]\s+(.{1,200}?)\s*$/gm;

const STOP = new Set(['of', 'the', 'a', 'an', 'as', 'in', 'per', 'your', 'no', 'number']);

function words(s: string): Set<string> {
  return new Set(s.toLowerCase().match(/[a-z]+/g)?.filter((w) => w.length > 1 && !STOP.has(w)) ?? []);
}

/** Overlap between a document label ("Joining date") and the form label hints ("Date of joining"). */
function hintScore(label: string, hints: string[] | undefined): number {
  if (!hints?.length) return 0;
  const lw = words(label);
  let best = 0;
  for (const h of hints) {
    let n = 0;
    for (const w of words(h)) if (lw.has(w)) n++;
    best = Math.max(best, n);
  }
  return best;
}

/**
 * @param hints form-field labels per wanted key (local only). When a document has several
 *   values of one type ("Date: …", "Joining date: …"), the label closest to the hint wins.
 */
export function extractByRules(text: string, want: (FieldType | TagType)[], hints: Partial<Record<string, string[]>> = {}): ExtractedItem[] {
  const wanted = new Set(want);
  const out: ExtractedItem[] = [];
  const seen = new Set<string>();
  const push = (key: FieldType | TagType, value: string) => {
    const v = value.trim().replace(/[.;,]+$/, '');
    if (!v || seen.has(key)) return;
    seen.add(key);
    out.push({ key, value: v });
  };

  // 1. Labelled lines: "Joining date: 6 January 2027". Best label match per key wins.
  const candidates = new Map<FieldType | TagType, { value: string; score: number; order: number }>();
  let order = 0;
  const offer = (key: FieldType | TagType, value: string, label: string) => {
    const score = hintScore(label, hints[key]);
    const cur = candidates.get(key);
    if (!cur || score > cur.score) candidates.set(key, { value, score, order: order++ });
  };
  for (const m of text.matchAll(KV_RE)) {
    const label = m[1]!;
    const value = m[2]!;
    const ft = typeField({ label, tag: 'input' });
    if (ft === 'OTHER' || ft === 'ESSAY' || isNeverFill(ft)) continue;
    if (wanted.has(ft)) offer(ft, value, label);
    const tag = FIELD_TO_TAG[ft];
    if (tag && wanted.has(tag) && !EXACT_SHARED(tag)) offer(tag, value, label);
  }
  for (const key of want) {
    const c = candidates.get(key);
    if (c) push(key, c.value);
  }

  // 2. Pattern spans for anything still missing.
  const spans = detectSpans(text);
  for (const key of want) {
    if (seen.has(key)) continue;
    const tag: TagType | null = isFieldType(key) ? FIELD_TO_TAG[key] : (key as TagType);
    if (!tag) continue;
    // Shared tag types (PERSON, ADDRESS, ID) only map to their primary field.
    if (isFieldType(key) && EXACT_SHARED(tag) && key !== 'FULL_NAME' && key !== 'ADDRESS_LINE') continue;
    const span = spans.find((s) => s.type === tag);
    if (span) push(key, span.text);
  }
  return out;
}

function EXACT_SHARED(tag: TagType): boolean {
  return tag === 'PERSON' || tag === 'ADDRESS' || tag === 'ID';
}

/** Tasks from raw/redacted text: imperative sentences, with a due date if one is nearby. */
export function extractTasksByRules(text: string): { title: string; due?: string }[] {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((s) => s.length > 8 && s.length < 240);
  const VERB = /\b(please\s+)?(submit|send|sign|complete|fill|upload|bring|pay|reply|confirm|register|attend|join|share|return|review|book|renew|carry|email|report|accept)\b/i;
  const DUE = /\b(?:by|before|on|until|no later than|due(?: on| by)?)\s+((?:<DATE_\d+>|<DOB_\d+>)|(?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+\s+\d{4})|(?:[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})|(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{4})|(?:\d{4}-\d{2}-\d{2}))/;
  const tasks: { title: string; due?: string }[] = [];
  const seen = new Set<string>();
  for (const s of sentences) {
    if (!VERB.test(s)) continue;
    const due = DUE.exec(s)?.[1];
    const title = s.replace(/\s+/g, ' ').replace(/[.!]+$/, '');
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tasks.push(due ? { title, due } : { title });
  }
  return tasks.slice(0, 20);
}
