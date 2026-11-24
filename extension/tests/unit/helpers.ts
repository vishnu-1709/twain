// Test helpers: a deterministic in-memory task (persona vault + content) and rule-based adapters.
import persona from '../../../site/demo/persona.json';
import { extractByRules } from '../../src/core/extractRules';
import { PlaceholderMap } from '../../src/core/placeholders';
import { detectSpans } from '../../src/core/redactor';
import type { DraftRequest, RunnerAdapters } from '../../src/core/runner';
import { FIELD_TO_TAG, isFieldType, type ContentSource, type FieldType, type LabeledValue, type TagType } from '../../src/core/types';

export const PERSONA = persona as unknown as Record<string, string>;

export const OFFER_EMAIL = `Dear Asha Raman,

We are pleased to offer you the role of Data Intern at Lumen Grid Technologies Pvt Ltd.
Joining date: 6 January 2027
Stipend: ₹25,000 per month
Role: Data Intern
Please sign and return the offer letter by 20 December 2026.
Please submit your PAN and bank details in the joining form before 30 December 2026.

Regards,
Kiran Rao
HR, Lumen Grid Technologies Pvt Ltd`;

export interface FakeTask {
  map: PlaceholderMap;
  adapters: RunnerAdapters;
  drafts: DraftRequest[];
  contents: Partial<Record<ContentSource, { raw: string; redacted: string; origin: string }>>;
}

export function makeTask(opts: { content?: Partial<Record<ContentSource, { raw: string; origin: string }>>; vault?: boolean } = {}): FakeTask {
  const map = new PlaceholderMap();
  const contents: FakeTask['contents'] = {};
  for (const [src, c] of Object.entries(opts.content ?? {})) {
    const source = src as ContentSource;
    contents[source] = { raw: c!.raw, origin: c!.origin, redacted: map.redact(c!.raw, detectSpans(c!.raw), { source, origin: c!.origin }) };
  }
  const drafts: DraftRequest[] = [];
  const adapters: RunnerAdapters = {
    content: (s) => (contents[s] ? { redacted: contents[s]!.redacted, origin: contents[s]!.origin } : null),
    extract: async (s, want) => {
      const c = contents[s];
      if (!c) return [];
      return extractByRules(c.raw, want).map((item): LabeledValue => {
        const tagType = (isFieldType(item.key) ? FIELD_TO_TAG[item.key] : item.key) as TagType;
        return map.assign({ type: tagType ?? 'ID', raw: item.value, source: s, origin: c.origin, ...(isFieldType(item.key) ? { fieldType: item.key } : {}) });
      });
    },
    vault: (ft: FieldType) => {
      if (opts.vault === false) return null;
      const raw = PERSONA[ft];
      const tag = FIELD_TO_TAG[ft];
      if (!raw || !tag) return null;
      return map.assign({ type: tag, raw, source: 'vault', origin: 'vault', fieldType: ft });
    },
    draft: async (req) => {
      drafts.push(req);
      if (req.target === 'reply') return { text: `Dear ${req.uses[0] ?? 'team'},\nThank you. I accept.\nRegards`, source: 'cloud' };
      if (req.taskType === 'extract_tasks') return { text: '- Sign the offer letter (due: <DATE_2>)', source: 'cloud' };
      if (req.field) return { text: `I am ${req.uses[0] ?? 'a student'} and I like data.`, source: 'cloud' };
      return { text: '- Offer for a Data Intern role.\n- Joining <DATE_1>.', source: 'cloud' };
    },
  };
  return { map, adapters, drafts, contents };
}
