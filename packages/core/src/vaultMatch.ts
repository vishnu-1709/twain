// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Vault exact-match redaction. The user's own details are tagged wherever they appear,
// including common variants, before any cloud-capable call. Works with no model at all.
//
// Variants covered:
//   names     full, any case/spacing, surname-first ("Raman Asha", "Raman, Asha"),
//             initials ("A. Raman", "A Raman", "Asha R."), first or last name alone
//   address   the full line and each comma-separated part ("Lakeview Residency", "12 Ring Road")
//   phone     with or without +91 / 0 prefix, any spacing, dashes, dots or brackets
//   IDs       formatted or not (Aadhaar 4-4-4, account numbers, PAN/IFSC in any case/spacing)
//   email     any case
//   DOB       14/08/2003, 14-08-2003, 14.08.2003, 2003-08-14, 14 Aug 2003, August 14, 2003
import { parseDate } from './dates';
import { resolveOverlaps } from './placeholders';
import { FIELD_TO_TAG, type FieldType, type Span, type TagType } from './types';

/**
 * Vault fields treated as private. Generic words (gender, country, state, role) are not:
 * redacting every "India" or "Student" would hide meaning without protecting anyone.
 */
export const PRIVATE_VAULT_FIELDS: readonly FieldType[] = [
  'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'DOB', 'ADDRESS_LINE', 'CITY',
  'PINCODE', 'PAN', 'AADHAAR', 'BANK_ACCOUNT', 'IFSC', 'ORG', 'URL',
];

export interface VaultMatcher {
  field: FieldType;
  type: TagType;
  /** The vault value this matcher stands for. */
  canonical: string;
  re: RegExp;
  variant: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Words in any case, any whitespace between them, on word boundaries. */
function wordsPattern(words: string[]): string {
  return words.map(esc).join('[\\s,]+');
}

function bounded(body: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'giu');
}

/** Characters with optional separators between them ("ABCPR1234K" ~ "abcpr 1234 k"). */
function charsPattern(s: string): string {
  return [...s.replace(/[\s.-]/g, '')].map(esc).join('[\\s.-]?');
}

function phonePattern(raw: string): RegExp | null {
  const digits = raw.replace(/\D/g, '');
  const local = digits.length > 10 ? digits.slice(-10) : digits;
  if (local.length < 8) return null;
  const core = local.split('').join('[\\s.()-]*');
  return new RegExp(`(?<![\\d(+])(?:\\(?(?:\\+|00)?\\s?\\(?91\\)?[\\s.-]*|0)?${core}(?!\\d)`, 'g');
}

function nameVariants(full: string): string[] {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return [full];
  const first = parts[0]!;
  const last = parts.at(-1)!;
  const middle = parts.slice(1, -1);
  const out = [
    wordsPattern(parts),
    wordsPattern([last, ...parts.slice(0, -1)]), // surname-first, with or without comma
    `${esc(first[0]!)}\\.?\\s*${middle.map((m) => `(?:${esc(m[0]!)}\\.?\\s*)?`).join('')}${esc(last)}`, // A. Raman
    `${esc(first)}\\s+${esc(last[0]!)}\\.`, // Asha R.
    `${esc(last)},?\\s+${esc(first[0]!)}\\.?`, // Raman, A.
    parts.map(esc).join('[\\s._-]?'), // ashaRaman, asha_raman, Asha-Raman
    parts.map((p) => `${esc(p[0]!)}\\.\\s?`).join('').replace(/\\s\?$/, ''), // A.R. / A. R.
  ];
  return out;
}

function dateVariants(raw: string): string[] {
  const d = parseDate(raw);
  if (!d) return [esc(raw)];
  const dd = String(d.d).padStart(2, '0');
  const mm = String(d.m).padStart(2, '0');
  const mon = MONTHS[d.m - 1]!;
  const day = `0?${d.d}(?:st|nd|rd|th)?`;
  const month = `(?:${mon}|${mon.slice(0, 3)}\\.?)`;
  return [
    `0?${d.d}[/.-]0?${d.m}[/.-]${d.y}`,
    `${d.y}-${mm}-${dd}`,
    `${day}\\s+${month},?\\s+${d.y}`,
    `${month}\\s+${day},?\\s+${d.y}`,
    `${month},?\\s+${d.y}`, // August 2003
  ];
}

/** Build matchers for every private vault value and its variants. */
export function vaultMatchers(entries: Partial<Record<FieldType, string>>): VaultMatcher[] {
  const out: VaultMatcher[] = [];
  const add = (field: FieldType, canonical: string, variant: string, re: RegExp | null) => {
    const type = FIELD_TO_TAG[field];
    if (re && type) out.push({ field, type, canonical, re, variant });
  };
  for (const field of PRIVATE_VAULT_FIELDS) {
    const raw = entries[field]?.trim();
    if (!raw || raw.length < 3) continue;
    switch (field) {
      case 'FULL_NAME':
        for (const v of nameVariants(raw)) add(field, raw, v, bounded(v));
        break;
      case 'FIRST_NAME':
      case 'LAST_NAME':
      case 'CITY':
      case 'ORG':
        add(field, raw, raw, bounded(wordsPattern(raw.split(/\s+/))));
        break;
      case 'ADDRESS_LINE': {
        add(field, raw, raw, bounded(wordsPattern(raw.split(/[\s,]+/))));
        for (const part of raw.split(',').map((p) => p.trim()).filter((p) => p.length >= 6)) {
          add(field, raw, part, bounded(wordsPattern(part.split(/\s+/))));
          // Spaces added or dropped inside a word ("Lake View Residency").
          add(field, raw, `${part} (spacing)`, bounded([...part.replace(/\s+/g, '')].map(esc).join('\\s?')));
        }
        break;
      }
      case 'PHONE':
        add(field, raw, 'phone', phonePattern(raw));
        break;
      case 'DOB':
        for (const v of dateVariants(raw)) add(field, raw, v, bounded(v));
        break;
      case 'EMAIL':
      case 'URL':
        add(field, raw, raw, new RegExp(`(?<![\\w.+-])${esc(raw)}(?![\\w-])`, 'gi'));
        break;
      default:
        // PAN, AADHAAR, BANK_ACCOUNT, IFSC, PINCODE: formatted or not, any case.
        add(field, raw, raw, new RegExp(`(?<![\\p{L}\\p{N}])${charsPattern(raw)}(?![\\p{L}\\p{N}])`, 'giu'));
    }
  }
  return out;
}

/** Spans for every occurrence of the user's own details. Longest match wins on overlap. */
export function vaultSpans(text: string, entries: Partial<Record<FieldType, string>>): Span[] {
  const spans: Span[] = [];
  for (const m of vaultMatchers(entries)) {
    m.re.lastIndex = 0;
    for (const hit of text.matchAll(m.re)) {
      const start = hit.index ?? 0;
      if (!hit[0].trim()) continue;
      spans.push({ start, end: start + hit[0].length, type: m.type, text: hit[0], by: 'rules' });
    }
  }
  return resolveOverlaps(spans);
}

/** The private vault values (what the golden-rule guard checks for). */
export function privateVaultValues(entries: Partial<Record<FieldType, string>>): string[] {
  return PRIVATE_VAULT_FIELDS.map((f) => entries[f]?.trim() ?? '').filter((v) => v.length >= 3);
}
