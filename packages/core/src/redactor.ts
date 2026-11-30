// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Rules-based private-span detection. Runs everywhere (no model needed) and is the fallback
// when the on-device model is unavailable (golden rule 2).
import { resolveOverlaps } from './placeholders';
import type { Span, TagType } from './types';

// ---------- checksums

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const VERHOEFF_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

export function verhoeffValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  const arr = digits.split('').reverse().map(Number);
  for (let i = 0; i < arr.length; i++) c = VERHOEFF_D[c]![VERHOEFF_P[i % 8]![arr[i]!]!]!;
  return c === 0;
}

export function verhoeffCheckDigit(digits: string): number {
  let c = 0;
  const arr = digits.split('').reverse().map(Number);
  for (let i = 0; i < arr.length; i++) c = VERHOEFF_D[c]![VERHOEFF_P[(i + 1) % 8]![arr[i]!]!]!;
  return VERHOEFF_INV[c]!;
}

export function luhnValid(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

// ---------- rules

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_RES = [
  /\b(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{2}\b/g,
  /\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,
  new RegExp(`\\b(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+(?:19|20)\\d{2}\\b`, 'gi'),
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}\\b`, 'gi'),
];

const TITLE_WORD = "[A-Z][a-z]+(?:['-][A-Z]?[a-z]+)?";
const NAME = `${TITLE_WORD}(?:\\s+(?:[A-Z]\\.\\s*)?${TITLE_WORD}){0,3}`;

interface Rule {
  type: TagType;
  re: RegExp;
  /** Capture group holding the value (default: whole match). */
  group?: number;
  check?: (value: string, text: string, start: number) => boolean;
  /** Override the type based on context. */
  retype?: (value: string, text: string, start: number) => TagType;
}

function near(text: string, start: number, re: RegExp, before = 48, after = 0): boolean {
  return re.test(text.slice(Math.max(0, start - before), start + after));
}

const BANK_WORDS = /(account|a\/c|acct|bank|savings|current a|credited to|beneficiary)/i;
const AADHAAR_WORDS = /(aadhaar|aadhar|uid|uidai)/i;
const DOB_WORDS = /(birth|dob|d\.o\.b|born)/i;

const RULES: Rule[] = [
  { type: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: 'URL', re: /\bhttps?:\/\/[^\s<>"')\]]+/g },
  { type: 'PAN', re: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g },
  { type: 'IFSC', re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g },
  {
    type: 'CARD',
    re: /(?<![\d-])(?:\d{4}[ -]?){3}\d{1,7}(?![\d-])/g,
    check: (v) => luhnValid(v.replace(/\D/g, '')) && !/^\d{12}$/.test(v.replace(/\s/g, '')),
  },
  {
    type: 'AADHAAR',
    re: /(?<![\d-])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\d-])/g,
    check: (v, text, start) => verhoeffValid(v.replace(/\D/g, '')) && !(near(text, start, BANK_WORDS) && !near(text, start, AADHAAR_WORDS)),
  },
  {
    type: 'ACCOUNT',
    re: /(?<![\d-])\d{9,18}(?![\d-])/g,
    check: (_v, text, start) => near(text, start, BANK_WORDS) && !near(text, start, AADHAAR_WORDS, 24),
  },
  {
    type: 'PHONE',
    re: /(?<![\d+])(?:(?:\+|00)91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g,
    check: (_v, text, start) => !near(text, start, BANK_WORDS, 24),
  },
  // International numbers (+44 20 7946 0958), and Indian landlines (080 4567 8900).
  { type: 'PHONE', re: /(?<![\d+])(?:\+|00)\d{1,3}(?:[\s.()-]*\d){7,12}(?!\d)/g },
  { type: 'PHONE', re: /(?<![\d+-])0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{4}(?!\d)/g, check: (v, text, start) => !near(text, start, BANK_WORDS, 24) && /^\d{10,11}$/.test(v.replace(/\D/g, '')) },
  // Obfuscated email: name [at] site [dot] com.
  { type: 'EMAIL', re: /[A-Za-z0-9._%+-]+\s?(?:\[at\]|\(at\))\s?[A-Za-z0-9-]+(?:(?:\.|\s?(?:\[dot\]|\(dot\))\s?)[A-Za-z0-9-]+)+/gi },
  // Other identity numbers: passport (letter + 7 digits), US SSN, and any long digit run. A wrong
  // check digit or an unknown format is still private, so it is tagged as ID.
  { type: 'ID', re: /(?<![A-Za-z0-9])[A-Z]\d{7}(?![A-Za-z0-9])/g },
  { type: 'ID', re: /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g },
  { type: 'ID', re: /(?<![\d+.,/-])\d{4}[ -]\d{4}[ -]\d{4}(?![\d-])/g },
  { type: 'ID', re: /(?<![\w+.,/-])\d{9,19}(?![\w])/g },
  {
    type: 'AMOUNT',
    re: /(?:₹|\bRs\.?|\bINR)\s?\d[\d,]*(?:\.\d{1,2})?(?:\s?(?:lakhs?|crores?|k)\b)?(?:\s?(?:per|\/)\s?(?:month|annum|year))?/gi,
  },
  { type: 'AMOUNT', re: /\b\d[\d,]*(?:\.\d{1,2})?\s?(?:rupees|INR)\b/gi },
  ...DATE_RES.map<Rule>((re) => ({
    type: 'DATE',
    re,
    retype: (_v, text, start) => (near(text, start, DOB_WORDS, 32) ? 'DOB' : 'DATE'),
  })),
  // Contextual names.
  { type: 'PERSON', re: new RegExp(`\\b(?:Dear|Hi|Hello)\\s+(${NAME})(?=\\s*[,\\n])`, 'g'), group: 1 },
  {
    type: 'PERSON',
    re: new RegExp(`\\b(?:Name|Full name|Candidate|Applicant|Employee name|Account holder|Holder name|Tenant|Landlord|Lessor|Lessee|From|To|Cc)\\s*[:\\-]\\s*(${NAME})`, 'gi'),
    group: 1,
    check: (v) => /^[A-Z]/.test(v),
  },
  { type: 'PERSON', re: new RegExp(`\\b(?:Mr|Ms|Mrs|Dr|Shri|Smt|Kumari)\\.?\\s+(${NAME})`, 'g'), group: 1 },
  {
    type: 'PERSON',
    re: new RegExp(`(?:Regards|Sincerely|Thanks|Thank you|Best|Warm regards|Yours (?:truly|faithfully|sincerely)),?\\s*\\n\\s*(${NAME})`, 'g'),
    group: 1,
  },
  {
    type: 'ADDRESS',
    re: /\b(?:Address|Residential address|Permanent address|Correspondence address|Property address)\s*[:\-]\s*([^\n]{6,160})/gi,
    group: 1,
  },
  { type: 'ADDRESS', re: /\b(?:PIN|Pincode|PIN code|Postal code)\s*[:\-]?\s*([1-9]\d{5})\b/gi, group: 1 },
  {
    type: 'ORG',
    re: /\b((?:[A-Z][A-Za-z&]+\s+){0,4}[A-Z][A-Za-z&]+\s+(?:Pvt\.?\s+Ltd\.?|Private Limited|Limited|Ltd\.?|LLP|Inc\.?|Technologies|Labs|Bank|University|College))(?=[\s,.;)]|$)/g,
    group: 1,
  },
  {
    type: 'ID',
    re: /\b(?:Ref(?:erence)?|Application|Employee|Emp|Candidate|Roll|Registration|Customer|Agreement|Policy)\s*(?:No\.?|Number|ID|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{3,24})\b/gi,
    group: 1,
    check: (v) => /\d/.test(v),
  },
];

export interface RedactorOptions {
  /** Restrict to some tag types. */
  only?: TagType[];
}

/** Find private spans in text with rules. Overlaps resolved; sorted by position. */
export function detectSpans(text: string, opts: RedactorOptions = {}): Span[] {
  const spans: Span[] = [];
  for (const rule of RULES) {
    if (opts.only && !opts.only.includes(rule.type) && !(rule.type === 'DATE' && opts.only.includes('DOB'))) continue;
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const value = rule.group ? m[rule.group] : m[0];
      if (!value) continue;
      const start = (m.index ?? 0) + (rule.group ? m[0].indexOf(value) : 0);
      const trimmed = value.replace(/[\s,.;:]+$/, '');
      if (!trimmed) continue;
      if (rule.check && !rule.check(trimmed, text, start)) continue;
      const type = rule.retype ? rule.retype(trimmed, text, start) : rule.type;
      if (opts.only && !opts.only.includes(type)) continue;
      spans.push({ start, end: start + trimmed.length, type, text: trimmed, by: 'rules' });
    }
  }
  return resolveOverlaps(spans);
}

/** Locate model-reported span texts inside the raw text (models return text, not offsets). */
export function locateSpans(text: string, found: { text: string; type: TagType }[]): Span[] {
  const spans: Span[] = [];
  for (const f of found) {
    const needle = f.text.trim();
    if (needle.length < 2) continue;
    let from = 0;
    for (;;) {
      const i = text.indexOf(needle, from);
      if (i < 0) break;
      spans.push({ start: i, end: i + needle.length, type: f.type, text: needle, by: 'model' });
      from = i + needle.length;
    }
  }
  return spans;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Pattern for a known value: whole words, case-insensitive, flexible whitespace/separators for numbers. */
export function knownValuePattern(value: string): RegExp | null {
  const v = value.trim();
  if (v.length < 3) return null;
  const digits = v.replace(/\D/g, '');
  if (digits.length >= 6 && digits.length >= v.replace(/\s/g, '').length - 4) {
    // Numbers: allow any spacing/dashes between digits ("98765 43210" == "9876543210").
    const core = (digits.length > 10 && /^\+?\s*91/.test(v) ? digits.slice(-10) : digits).split('').join('[\\s-]?');
    return new RegExp(`(?<!\\d)${core}(?!\\d)`, 'g');
  }
  const body = v.split(/\s+/).map(escapeRe).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu');
}

/**
 * Spans for values the user's vault already holds: they are private wherever they appear
 * (a city or a college name in an email gets a tag too).
 */
export function knownValueSpans(text: string, known: { value: string; type: TagType }[]): Span[] {
  const spans: Span[] = [];
  for (const k of known) {
    const re = knownValuePattern(k.value);
    if (!re) continue;
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      spans.push({ start, end: start + m[0].length, type: k.type, text: m[0], by: 'rules' });
    }
  }
  return spans;
}

/** Merge rule spans and model spans; rules win on ties because they are exact. */
export function mergeSpans(a: Span[], b: Span[]): Span[] {
  return resolveOverlaps([...a, ...b]);
}
