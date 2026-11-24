// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Placeholder map: raw private value <-> tag (`<PAN_1>`). One map per task, in memory only,
// wiped when the task ends (golden rule 8).
//
// Same raw value -> same tag within a task. "Same" means equal after normalisation:
// case and whitespace for names/emails/orgs/addresses, digits only for numbers, uppercase
// for PAN/IFSC. Different spellings of a name ("Asha Verma" vs "A. Verma") get two tags.
import { TAG_IN_TEXT_RE } from './schemas';
import { sensitivityOf, type FieldType, type LabeledValue, type Source, type Span, type TagType } from './types';

export function normaliseValue(type: TagType, raw: string): string {
  const s = raw.trim().replace(/\s+/g, ' ');
  switch (type) {
    case 'PHONE': {
      const d = s.replace(/\D/g, '');
      return d.length > 10 ? d.slice(-10) : d;
    }
    case 'AADHAAR':
    case 'ACCOUNT':
    case 'CARD':
      return s.replace(/\D/g, '');
    case 'PAN':
    case 'IFSC':
      return s.toUpperCase().replace(/\s/g, '');
    case 'AMOUNT':
      return s.replace(/[\s,]/g, '').toLowerCase();
    default:
      return s.toLowerCase();
  }
}

export interface AssignInput {
  type: TagType;
  raw: string;
  source: Source;
  origin: string;
  fieldType?: FieldType;
}

export interface RestoreOptions {
  /** Restore HIGH-sensitivity tags too (summary shown locally, or user approved). */
  allowHigh: boolean;
  /** Tags the user approved individually. */
  approved?: ReadonlySet<string>;
}

export interface RestoreResult {
  text: string;
  /** HIGH values left as tags, waiting for approval. */
  held: LabeledValue[];
  /** Tags in the text that this task never issued (dropped from output). */
  unknown: string[];
}

export class PlaceholderMap {
  private byKey = new Map<string, LabeledValue>();
  private byTag = new Map<string, LabeledValue>();
  private counters = new Map<TagType, number>();
  private wiped = false;

  assign(input: AssignInput): LabeledValue {
    if (this.wiped) throw new Error('placeholder map wiped');
    const raw = input.raw.trim();
    const key = `${input.type}|${normaliseValue(input.type, raw)}`;
    const existing = this.byKey.get(key);
    if (existing) {
      // Keep the most precise field type we learn about.
      if (!existing.fieldType && input.fieldType) existing.fieldType = input.fieldType;
      // A value the user's own vault holds is trusted as a vault value, wherever else it appears.
      if (input.source === 'vault' && existing.source !== 'vault') {
        existing.source = 'vault';
        existing.origin = 'vault';
        if (input.fieldType) existing.fieldType = input.fieldType;
      }
      return existing;
    }
    const n = (this.counters.get(input.type) ?? 0) + 1;
    this.counters.set(input.type, n);
    const tag = `<${input.type}_${n}>`;
    const value: LabeledValue = {
      id: `v${this.byTag.size + 1}`,
      type: input.type,
      raw,
      source: input.source,
      origin: input.origin,
      sensitivity: sensitivityOf(input.type),
      tag,
      ...(input.fieldType ? { fieldType: input.fieldType } : {}),
    };
    this.byKey.set(key, value);
    this.byTag.set(tag, value);
    return value;
  }

  get(tag: string): LabeledValue | undefined {
    return this.byTag.get(tag);
  }

  has(tag: string): boolean {
    return this.byTag.has(tag);
  }

  values(): LabeledValue[] {
    return [...this.byTag.values()];
  }

  get size(): number {
    return this.byTag.size;
  }

  /** Tag list the planner may see: tag + type only. */
  tagList(): { tag: string; type: TagType }[] {
    return this.values().map((v) => ({ tag: v.tag, type: v.type }));
  }

  /** Replace spans in text with tags. Overlapping spans: the first (after sorting) wins. */
  redact(text: string, spans: Span[], meta: { source: Source; origin: string }): string {
    const sorted = resolveOverlaps(spans);
    let out = '';
    let pos = 0;
    for (const s of sorted) {
      if (s.start < pos) continue;
      const v = this.assign({ type: s.type, raw: text.slice(s.start, s.end), source: meta.source, origin: meta.origin });
      out += text.slice(pos, s.start) + v.tag;
      pos = s.end;
    }
    return out + text.slice(pos);
  }

  /** Swap tags back for real values, locally. HIGH tags stay unless allowed or approved. */
  restore(text: string, opts: RestoreOptions): RestoreResult {
    const held: LabeledValue[] = [];
    const unknown: string[] = [];
    const out = text.replace(TAG_IN_TEXT_RE, (tag) => {
      const v = this.byTag.get(tag);
      if (!v) {
        unknown.push(tag);
        return '';
      }
      if (v.sensitivity === 'HIGH' && !opts.allowHigh && !opts.approved?.has(tag)) {
        if (!held.includes(v)) held.push(v);
        return tag;
      }
      return v.raw;
    });
    return { text: out, held, unknown };
  }

  /** Raw values, for the leak check. */
  rawValues(): string[] {
    return this.values().map((v) => v.raw);
  }

  /** Wipe everything. The map cannot be used afterwards. */
  wipe(): void {
    for (const v of this.byTag.values()) v.raw = '';
    this.byKey.clear();
    this.byTag.clear();
    this.counters.clear();
    this.wiped = true;
  }

  get isWiped(): boolean {
    return this.wiped;
  }
}

const PRIORITY: Record<TagType, number> = {
  CARD: 10, AADHAAR: 9, PAN: 9, IFSC: 9, ACCOUNT: 8, EMAIL: 8, URL: 7, PHONE: 7, DOB: 6,
  DATE: 5, AMOUNT: 5, ID: 4, ADDRESS: 4, PERSON: 3, ORG: 2,
};

/** Sort spans and drop overlaps: longer and higher-priority spans win. */
export function resolveOverlaps(spans: Span[]): Span[] {
  const ranked = [...spans]
    .filter((s) => s.end > s.start)
    .sort((a, b) => b.end - b.start - (a.end - a.start) || PRIORITY[b.type] - PRIORITY[a.type] || a.start - b.start);
  const kept: Span[] = [];
  for (const s of ranked) {
    if (kept.some((k) => s.start < k.end && k.start < s.end)) continue;
    kept.push(s);
  }
  return kept.sort((a, b) => a.start - b.start);
}
