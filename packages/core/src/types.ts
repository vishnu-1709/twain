// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Core contracts (BUILD_PLAN section 2). Pure TS: no DOM, no chrome.*, no network.

export const TAG_TYPES = [
  'PERSON', 'EMAIL', 'PHONE', 'ADDRESS', 'DOB', 'PAN', 'AADHAAR', 'ACCOUNT',
  'IFSC', 'CARD', 'AMOUNT', 'DATE', 'ORG', 'URL', 'ID',
] as const;
export type TagType = (typeof TAG_TYPES)[number];

export const FILLABLE_FIELD_TYPES = [
  'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'DOB', 'GENDER',
  'ADDRESS_LINE', 'CITY', 'STATE', 'PINCODE', 'COUNTRY', 'PAN', 'AADHAAR',
  'BANK_ACCOUNT', 'IFSC', 'ORG', 'ROLE', 'DATE', 'AMOUNT', 'ESSAY', 'URL', 'OTHER',
] as const;
export const NEVER_FILL_TYPES = ['PASSWORD', 'OTP', 'CARD_NUMBER', 'CVV'] as const;
export const FIELD_TYPES = [...FILLABLE_FIELD_TYPES, ...NEVER_FILL_TYPES] as const;
export type FillableFieldType = (typeof FILLABLE_FIELD_TYPES)[number];
export type NeverFillType = (typeof NEVER_FILL_TYPES)[number];
export type FieldType = (typeof FIELD_TYPES)[number];

export type Sensitivity = 'HIGH' | 'MEDIUM' | 'LOW';
export type Source = 'vault' | 'email' | 'doc' | 'page' | 'user';
export type ContentSource = 'email' | 'doc' | 'page';

export interface LabeledValue {
  id: string;
  type: TagType;
  raw: string;
  source: Source;
  /** Origin the value came from, e.g. "https://mail.google.com" or "vault". */
  origin: string;
  sensitivity: Sensitivity;
  tag: string;
  /** Present for vault values and extracted field values: the precise field type. */
  fieldType?: FieldType;
}

/** What the planner sees for a form field. */
export interface TypedField {
  id: string;
  type: FieldType;
  required: boolean;
  topic?: string;
}

export type InferenceMode = 'ONLY_ON_DEVICE' | 'PREFER_ON_DEVICE' | 'PREFER_IN_CLOUD' | 'ONLY_IN_CLOUD';
export type InferenceSource = 'on-device' | 'cloud' | 'rules';

export type ValueRef = string; // validated by ValueRefSchema: vault.X | $sN.X | <TAG_n>

export type Step =
  | { tool: 'read_content'; source: ContentSource }
  | { tool: 'extract'; source: ContentSource; want: (FieldType | TagType)[] }
  | { tool: 'fill_field'; field: string; value: ValueRef }
  | { tool: 'draft_text'; target: string; instruction: string; uses: ValueRef[] }
  | { tool: 'ask_user'; question: string };

export type TaskType = 'fill_form' | 'summarise' | 'reply' | 'extract_tasks' | 'qa';

export interface Plan {
  taskType: TaskType;
  steps: Step[];
}

/** A character span in raw text that holds a private value. */
export interface Span {
  start: number;
  end: number;
  type: TagType;
  text: string;
  /** Which detector found it. */
  by: 'rules' | 'model';
}

export const HIGH_TAGS: readonly TagType[] = ['PAN', 'AADHAAR', 'ACCOUNT', 'IFSC', 'CARD', 'DOB'];
export const MEDIUM_TAGS: readonly TagType[] = ['PERSON', 'EMAIL', 'PHONE', 'ADDRESS', 'ID'];
export const LOW_TAGS: readonly TagType[] = ['AMOUNT', 'DATE', 'ORG', 'URL'];

export function sensitivityOf(type: TagType): Sensitivity {
  if (HIGH_TAGS.includes(type)) return 'HIGH';
  if (MEDIUM_TAGS.includes(type)) return 'MEDIUM';
  return 'LOW';
}

export function isNeverFill(type: FieldType): type is NeverFillType {
  return (NEVER_FILL_TYPES as readonly string[]).includes(type);
}

export function isFieldType(s: string): s is FieldType {
  return (FIELD_TYPES as readonly string[]).includes(s);
}

export function isTagType(s: string): s is TagType {
  return (TAG_TYPES as readonly string[]).includes(s);
}

/** Tag type that a value for this field type carries. ESSAY and never-fill types have none. */
export const FIELD_TO_TAG: Record<FieldType, TagType | null> = {
  FULL_NAME: 'PERSON', FIRST_NAME: 'PERSON', LAST_NAME: 'PERSON',
  EMAIL: 'EMAIL', PHONE: 'PHONE', DOB: 'DOB', GENDER: 'ID',
  ADDRESS_LINE: 'ADDRESS', CITY: 'ADDRESS', STATE: 'ADDRESS', PINCODE: 'ADDRESS', COUNTRY: 'ADDRESS',
  PAN: 'PAN', AADHAAR: 'AADHAAR', BANK_ACCOUNT: 'ACCOUNT', IFSC: 'IFSC',
  ORG: 'ORG', ROLE: 'ID', DATE: 'DATE', AMOUNT: 'AMOUNT', ESSAY: null, URL: 'URL', OTHER: 'ID',
  PASSWORD: null, OTP: null, CARD_NUMBER: null, CVV: null,
};

/** Which tag types a field may accept (policy compatibility table). */
export const FIELD_ACCEPTS: Record<FieldType, readonly TagType[]> = {
  FULL_NAME: ['PERSON'], FIRST_NAME: ['PERSON'], LAST_NAME: ['PERSON'],
  EMAIL: ['EMAIL'], PHONE: ['PHONE'], DOB: ['DOB', 'DATE'], GENDER: ['ID'],
  ADDRESS_LINE: ['ADDRESS'], CITY: ['ADDRESS'], STATE: ['ADDRESS'], PINCODE: ['ADDRESS'], COUNTRY: ['ADDRESS'],
  PAN: ['PAN'], AADHAAR: ['AADHAAR'], BANK_ACCOUNT: ['ACCOUNT'], IFSC: ['IFSC'],
  ORG: ['ORG'], ROLE: ['ID'], DATE: ['DATE', 'DOB'], AMOUNT: ['AMOUNT'], ESSAY: [], URL: ['URL'],
  OTHER: ['ID', 'ORG', 'DATE', 'AMOUNT', 'URL'],
  PASSWORD: [], OTP: [], CARD_NUMBER: [], CVV: [],
};

/** Field types whose tag is shared by several field types; these need an exact field-type match. */
export const EXACT_MATCH_TAGS: readonly TagType[] = ['PERSON', 'ADDRESS', 'ID'];

/** Sensitivity of a field-typed value (vault entries). */
export function sensitivityOfField(type: FieldType): Sensitivity {
  const tag = FIELD_TO_TAG[type];
  if (!tag) return isNeverFill(type) ? 'HIGH' : 'LOW';
  return sensitivityOf(tag);
}
